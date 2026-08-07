import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { MemoryStore } from "../src/store/memory.js";
import { S3Store } from "../src/store/s3.js";
import {
  bodyFor,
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

describe("MemoryStore.readJsonStrict", () => {
  it("returns null for a missing key", async () => {
    const store = new MemoryStore();
    expect(await store.readJsonStrict("missing.json", Schema)).toBeNull();
  });

  it("throws when stored data fails the schema instead of masking corruption", async () => {
    const store = new MemoryStore();
    await store.writeJson("bad.json", { n: "not a number" }, "max-age=60");
    await expect(store.readJsonStrict("bad.json", Schema)).rejects.toThrow();
  });
});

describe("S3Store.readJsonStrict", () => {
  it("returns null when the key does not exist (first run)", async () => {
    const noSuchKey = Object.assign(new Error("The specified key does not exist."), { name: "NoSuchKey" });
    const client = { send: vi.fn(async () => { throw noSuchKey; }) };
    const store = new S3Store("bucket", client as never);
    expect(await store.readJsonStrict("private/x.json", Schema)).toBeNull();
  });

  it("rethrows transient S3 errors instead of treating them as an empty file", async () => {
    const throttled = Object.assign(new Error("Please reduce your request rate."), { name: "SlowDown" });
    const client = { send: vi.fn(async () => { throw throttled; }) };
    const store = new S3Store("bucket", client as never);
    await expect(store.readJsonStrict("private/x.json", Schema)).rejects.toThrow("Please reduce your request rate.");
  });

  it("parses a present body through the schema", async () => {
    const client = {
      send: vi.fn(async () => ({ Body: { transformToString: async () => JSON.stringify({ n: 7 }) } })),
    };
    const store = new S3Store("bucket", client as never);
    expect(await store.readJsonStrict("private/x.json", Schema)).toEqual({ n: 7 });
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

  it("fails loudly when the subscriber registry cannot be read (never a silent empty send)", async () => {
    // A transient S3 error must surface to the composite notifier, not resolve
    // as "delivered to zero subscribers" — that would record the transition and
    // never retry, so every public subscriber would silently miss the alert.
    const store = new MemoryStore();
    store.readJsonStrict = async () => {
      throw new Error("S3 throttled");
    };
    const fetch: NonNullable<TelegramNotifierOptions["fetch"]> = vi.fn();

    await expect(new TelegramSubscribersNotifier({ botToken: "123:secret-token", store, fetch }).send(note)).rejects.toThrow(
      "S3 throttled",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reads the registry once per notifier instance across notifications", async () => {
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
        ],
      },
      "no-store",
    );
    const readSpy = vi.spyOn(store, "readJsonStrict");
    const fetch: NonNullable<TelegramNotifierOptions["fetch"]> = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
      text: async () => "",
    }));
    const notifier = new TelegramSubscribersNotifier({ botToken: "123:secret-token", store, fetch });

    await notifier.send(note);
    await notifier.send(note);

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(readSpy).toHaveBeenCalledTimes(1);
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
  const failing = (sent: string[], label: string): Notifier => ({
    send: async () => {
      sent.push(label);
      throw new Error(`${label} delivery failed`);
    },
  });
  const succeeding = (sent: string[], label: string): Notifier => ({
    send: async () => {
      sent.push(label);
    },
  });

  it("resolves and logs when at least one channel delivered", async () => {
    // Rethrowing after a successful SNS publish would abort the state write,
    // so the next run re-detects the same transition and sends a duplicate
    // email every 5 minutes until the broken channel recovers.
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const sent: string[] = [];

    await expect(new CompositeNotifier([succeeding(sent, "sns"), failing(sent, "telegram")]).send(note)).resolves.toBeUndefined();

    expect(sent).toEqual(["sns", "telegram"]);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("notifier_partial_failure"));
    spy.mockRestore();
  });

  it("attempts every notifier and throws when all fail so the transition retries next run", async () => {
    const sent: string[] = [];

    await expect(new CompositeNotifier([failing(sent, "sns"), failing(sent, "telegram")]).send(note)).rejects.toThrow();
    expect(sent).toEqual(["sns", "telegram"]);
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

  it("adds the injected public Slack subscriber notifier when enabled", () => {
    const slackSubscribers: Notifier = { send: vi.fn(async () => {}) };
    expect(
      buildNotifierFromEnv(
        {
          SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:123:barometer",
          SLACK_SUBSCRIPTIONS_ENABLED: "true",
        },
        { slackSubscribers },
      ),
    ).toBeInstanceOf(CompositeNotifier);
  });

  it("fails fast when public Slack delivery is enabled without its runtime dependency", () => {
    expect(() =>
      buildNotifierFromEnv({
        SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:123:barometer",
        SLACK_SUBSCRIPTIONS_ENABLED: "true",
      }),
    ).toThrow("Slack subscriber notifier is required");
  });
});

describe("bodyFor storm notifications", () => {
  it("names the front and frames it as a shared-infrastructure event", () => {
    const body = bodyFor({
      kind: "storm-front",
      providerId: "storm-front",
      displayName: "Storm front",
      status: "major_outage",
      providers: ["AWS", "Cloudflare", "GitHub"],
    });
    expect(body).toContain("3 providers are down at once");
    expect(body).toContain("Down: AWS, Cloudflare, GitHub");
  });

  it("storm-clear reads as an all-clear without claiming full recovery", () => {
    const body = bodyFor({
      kind: "storm-clear",
      providerId: "storm-front",
      displayName: "Storm front",
      status: "operational",
    });
    expect(body).toContain("cleared");
    expect(body).toContain("recovering individually");
  });
});

describe("TelegramSubscribersNotifier provider filters", () => {
  async function seededStore(): Promise<MemoryStore> {
    const store = new MemoryStore();
    await store.writeJson(
      "private/telegram-subscribers.json",
      {
        nextUpdateId: 10,
        updatedAt: "2026-08-07T12:00:00.000Z",
        subscribers: [
          {
            chatId: "all",
            chatType: "private",
            status: "active",
            subscribedAt: "2026-08-07T12:00:00.000Z",
            lastSeenAt: "2026-08-07T12:00:00.000Z",
          },
          {
            chatId: "aws-only",
            chatType: "private",
            status: "active",
            subscribedAt: "2026-08-07T12:00:00.000Z",
            lastSeenAt: "2026-08-07T12:00:00.000Z",
            providers: ["aws"],
          },
        ],
      },
      "no-store",
    );
    return store;
  }

  function telegramFetch() {
    return vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
      text: async () => "",
    })) as NonNullable<TelegramNotifierOptions["fetch"]>;
  }

  it("skips subscribers whose filter excludes the provider", async () => {
    const fetch = telegramFetch();
    await new TelegramSubscribersNotifier({ botToken: "123:t", store: await seededStore(), fetch }).send(note); // providerId "a"
    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(vi.mocked(fetch).mock.calls[0]![1].body).chat_id).toBe("all");
  });

  it("delivers to a filtered subscriber when their provider is the one alerting", async () => {
    const fetch = telegramFetch();
    const awsNote: Notification = { ...note, providerId: "aws", displayName: "AWS" };
    await new TelegramSubscribersNotifier({ botToken: "123:t", store: await seededStore(), fetch }).send(awsNote);
    const chatIds = vi.mocked(fetch).mock.calls.map((call) => JSON.parse(call[1].body).chat_id);
    expect(chatIds.sort()).toEqual(["all", "aws-only"]);
  });

  it("storm-front notices reach every subscriber regardless of filter", async () => {
    const fetch = telegramFetch();
    const stormNote: Notification = {
      kind: "storm-front",
      providerId: "storm-front",
      displayName: "Storm front",
      status: "major_outage",
      providers: ["AWS", "Cloudflare", "GitHub"],
    };
    await new TelegramSubscribersNotifier({ botToken: "123:t", store: await seededStore(), fetch }).send(stormNote);
    expect(vi.mocked(fetch).mock.calls).toHaveLength(2);
  });
});
