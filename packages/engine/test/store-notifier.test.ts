import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { MemoryStore } from "../src/store/memory.js";
import {
  buildNotifierFromEnv,
  CompositeNotifier,
  ConsoleNotifier,
  SnsNotifier,
  TelegramSubscribersNotifier,
  TelegramNotifier,
  type TelegramNotifierOptions,
  type Notifier,
} from "../src/alerting/notifier.js";
import type { Notification } from "../src/alerting/machine.js";

const Schema = z.object({ n: z.number() });
const note: Notification = {
  kind: "outage",
  providerId: "a",
  displayName: "A",
  status: "major_outage",
  incidentTitle: "Elevated errors",
  incidentUrl: "https://example.com/incidents/a",
};

describe("MemoryStore", () => {
  it("round-trips a written value through its schema", async () => {
    const store = new MemoryStore();
    await store.writeJson("status/x.json", { n: 7 }, "max-age=60");
    expect(await store.readJson("status/x.json", Schema, { n: 0 })).toEqual({ n: 7 });
  });

  it("returns the fallback for a missing key (first run)", async () => {
    const store = new MemoryStore();
    expect(await store.readJson("missing.json", Schema, { n: -1 })).toEqual({ n: -1 });
  });

  it("returns the fallback when stored data fails the schema", async () => {
    const store = new MemoryStore();
    await store.writeJson("bad.json", { n: "not a number" }, "max-age=60");
    expect(await store.readJson("bad.json", Schema, { n: 0 })).toEqual({ n: 0 });
  });

  it("can store plain text artifacts", async () => {
    const store = new MemoryStore();
    await store.writeText("status/badge.svg", "<svg/>", "image/svg+xml", "max-age=60");
    expect(store.readText("status/badge.svg")).toBe("<svg/>");
  });
});

describe("ConsoleNotifier", () => {
  it("collects notifications and logs them", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const notifier = new ConsoleNotifier();
    await notifier.send(note);
    expect(notifier.sent).toEqual([note]);
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });
});

describe("TelegramNotifier", () => {
  it("posts a plain text sendMessage payload to Telegram", async () => {
    const fetch: NonNullable<TelegramNotifierOptions["fetch"]> = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
      text: async () => "",
    }));
    const notifier = new TelegramNotifier({
      botToken: "123:secret-token",
      chatId: "-100123",
      disableNotification: true,
      fetch,
    });

    await notifier.send(note);

    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(url).toBe("https://api.telegram.org/bot123:secret-token/sendMessage");
    expect(init.method).toBe("POST");
    expect(init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({
      chat_id: "-100123",
      text: "A is reporting major_outage.\nIncident: Elevated errors\nhttps://example.com/incidents/a",
      disable_notification: true,
    });
  });

  it("throws Telegram errors without leaking the bot token", async () => {
    const fetch: NonNullable<TelegramNotifierOptions["fetch"]> = vi.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({ ok: false, description: "Bad Request: chat not found" }),
      text: async () => "",
    }));
    const notifier = new TelegramNotifier({ botToken: "123:secret-token", chatId: "missing", fetch });

    await expect(notifier.send(note)).rejects.toThrow("Telegram sendMessage failed (400): Bad Request: chat not found");
    await expect(notifier.send(note)).rejects.not.toThrow("secret-token");
  });
});

describe("TelegramSubscribersNotifier", () => {
  it("broadcasts alerts to active subscribers only", async () => {
    const store = new MemoryStore();
    await store.writeJson(
      "private/telegram-subscribers.json",
      {
        nextUpdateId: 10,
        updatedAt: "2026-07-05T12:00:00.000Z",
        subscribers: [
          {
            chatId: "1",
            chatType: "private",
            status: "active",
            subscribedAt: "2026-07-05T12:00:00.000Z",
            lastSeenAt: "2026-07-05T12:00:00.000Z",
          },
          {
            chatId: "2",
            chatType: "private",
            status: "unsubscribed",
            subscribedAt: "2026-07-05T12:00:00.000Z",
            lastSeenAt: "2026-07-05T12:05:00.000Z",
            unsubscribedAt: "2026-07-05T12:05:00.000Z",
          },
        ],
      },
      "no-store",
    );
    const fetch: NonNullable<TelegramNotifierOptions["fetch"]> = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
      text: async () => "",
    }));

    await new TelegramSubscribersNotifier({ botToken: "123:secret-token", store, fetch }).send(note);

    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(vi.mocked(fetch).mock.calls[0]![1].body).chat_id).toBe("1");
  });

  it("logs subscriber delivery failures without failing the alert", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const store = new MemoryStore();
    await store.writeJson(
      "private/telegram-subscribers.json",
      {
        nextUpdateId: null,
        updatedAt: "2026-07-05T12:00:00.000Z",
        subscribers: [
          {
            chatId: "1",
            chatType: "private",
            status: "active",
            subscribedAt: "2026-07-05T12:00:00.000Z",
            lastSeenAt: "2026-07-05T12:00:00.000Z",
          },
        ],
      },
      "no-store",
    );
    const fetch: NonNullable<TelegramNotifierOptions["fetch"]> = vi.fn(async () => ({
      ok: false,
      status: 403,
      json: async () => ({ ok: false, description: "Forbidden: bot was blocked by the user" }),
      text: async () => "",
    }));

    await expect(new TelegramSubscribersNotifier({ botToken: "123:secret-token", store, fetch }).send(note)).resolves.toBeUndefined();

    expect(spy).toHaveBeenCalledWith(expect.stringContaining("telegram_subscriber_send_failed"));
    spy.mockRestore();
  });
});

describe("CompositeNotifier", () => {
  it("attempts every notifier before surfacing a delivery failure", async () => {
    const sent: string[] = [];
    const failing: Notifier = {
      send: async () => {
        sent.push("failing");
        throw new Error("delivery failed");
      },
    };
    const succeeding: Notifier = {
      send: async () => {
        sent.push("succeeding");
      },
    };

    await expect(new CompositeNotifier([failing, succeeding]).send(note)).rejects.toThrow("delivery failed");
    expect(sent).toEqual(["failing", "succeeding"]);
  });
});

describe("buildNotifierFromEnv", () => {
  it("keeps SNS as the default notifier", () => {
    expect(buildNotifierFromEnv({ SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:123:barometer" })).toBeInstanceOf(SnsNotifier);
  });

  it("adds Telegram when credentials are configured", () => {
    const notifier = buildNotifierFromEnv({
      SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:123:barometer",
      TELEGRAM_BOT_TOKEN: "123:secret-token",
      TELEGRAM_CHAT_ID: "-100123",
    });
    expect(notifier).toBeInstanceOf(CompositeNotifier);
  });

  it("fails fast when Telegram is explicitly enabled without credentials", () => {
    expect(() =>
      buildNotifierFromEnv({
        SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:123:barometer",
        TELEGRAM_ENABLED: "true",
      }),
    ).toThrow("Missing required env var: TELEGRAM_BOT_TOKEN");
  });

  it("adds public Telegram subscribers when subscription delivery is configured", () => {
    const notifier = buildNotifierFromEnv(
      {
        SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:123:barometer",
        TELEGRAM_SUBSCRIPTIONS_ENABLED: "true",
        TELEGRAM_BOT_TOKEN: "123:secret-token",
      },
      { store: new MemoryStore() },
    );
    expect(notifier).toBeInstanceOf(CompositeNotifier);
  });

  it("does not treat a public-subscription bot token as owner Telegram by itself", () => {
    expect(
      buildNotifierFromEnv({
        SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:123:barometer",
        TELEGRAM_BOT_TOKEN: "123:secret-token",
      }),
    ).toBeInstanceOf(SnsNotifier);
  });
});
