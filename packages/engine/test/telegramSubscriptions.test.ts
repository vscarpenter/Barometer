import { describe, expect, it, vi } from "vitest";
import { TelegramSubscribeConfigSchema, TelegramSubscribersFileSchema } from "@barometer/types";
import { MemoryStore } from "../src/store/memory.js";
import {
  applyTelegramUpdates,
  normalizeBotUsername,
  PUBLIC_SUBSCRIBE_CONFIG_KEY,
  syncTelegramSubscriptions,
  syncTelegramSubscriptionsSafe,
  telegramSubscriptionOptionsFromEnv,
} from "../src/telegramSubscriptions.js";
import type { TelegramFetchLike } from "../src/telegram.js";

const NOW = "2026-07-05T12:00:00.000Z";

function okJson(body: unknown): Awaited<ReturnType<TelegramFetchLike>> {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => "",
  };
}

describe("telegramSubscriptionOptionsFromEnv", () => {
  it("is disabled unless public subscriptions are enabled", () => {
    expect(telegramSubscriptionOptionsFromEnv({ TELEGRAM_BOT_TOKEN: "token" })).toBeNull();
  });

  it("normalizes bot usernames from common forms", () => {
    expect(normalizeBotUsername("@Barometer_vinny_dev_bot")).toBe("Barometer_vinny_dev_bot");
    expect(normalizeBotUsername("https://t.me/Barometer_vinny_dev_bot?start=barometer")).toBe(
      "Barometer_vinny_dev_bot",
    );
  });
});

describe("applyTelegramUpdates", () => {
  it("subscribes a chat from /start and advances the next update id", () => {
    const result = applyTelegramUpdates(
      { nextUpdateId: null, updatedAt: NOW, subscribers: [] },
      [
        {
          update_id: 41,
          message: {
            message_id: 1,
            chat: {
              id: 987654321,
              type: "private",
              first_name: "Ada",
              last_name: "Lovelace",
              username: "ada_lovelace",
            },
            text: "/start",
          },
        },
      ],
      NOW,
      "BarometerBot",
    );

    expect(result.registry.nextUpdateId).toBe(42);
    expect(result.registry.subscribers).toEqual([
      {
        chatId: "987654321",
        chatType: "private",
        status: "active",
        subscribedAt: NOW,
        lastSeenAt: NOW,
        unsubscribedAt: null,
        firstName: "Ada",
        lastName: "Lovelace",
        username: "ada_lovelace",
      },
    ]);
    expect(result.confirmations[0]?.text).toContain("subscribed");
  });

  it("unsubscribes an existing chat from /stop", () => {
    const result = applyTelegramUpdates(
      {
        nextUpdateId: 20,
        updatedAt: NOW,
        subscribers: [
          {
            chatId: "987654321",
            chatType: "private",
            status: "active",
            subscribedAt: "2026-07-05T11:00:00.000Z",
            lastSeenAt: "2026-07-05T11:00:00.000Z",
          },
        ],
      },
      [
        {
          update_id: 20,
          message: {
            message_id: 2,
            chat: { id: 987654321, type: "private", first_name: "Ada" },
            text: "/stop",
          },
        },
      ],
      NOW,
      "BarometerBot",
    );

    expect(result.registry.nextUpdateId).toBe(21);
    expect(result.registry.subscribers[0]).toMatchObject({
      chatId: "987654321",
      status: "unsubscribed",
      subscribedAt: "2026-07-05T11:00:00.000Z",
      unsubscribedAt: NOW,
    });
    expect(result.confirmations[0]?.text).toContain("unsubscribed");
  });

  it("ignores commands addressed to a different bot", () => {
    // Telegram delivers every /-prefixed group message to every bot in the
    // chat, so "/stop@OtherBot" reaches us too — acting on it would let any
    // other bot's users silently unsubscribe a whole group from Barometer.
    const result = applyTelegramUpdates(
      {
        nextUpdateId: 20,
        updatedAt: NOW,
        subscribers: [
          {
            chatId: "-100555",
            chatType: "group",
            status: "active",
            subscribedAt: "2026-07-05T11:00:00.000Z",
            lastSeenAt: "2026-07-05T11:00:00.000Z",
          },
        ],
      },
      [
        {
          update_id: 20,
          message: {
            message_id: 3,
            chat: { id: -100555, type: "group", title: "Ops room" },
            text: "/stop@OtherBot",
          },
        },
      ],
      NOW,
      "BarometerBot",
    );

    expect(result.registry.subscribers[0]?.status).toBe("active");
    expect(result.confirmations).toEqual([]);
    expect(result.registry.nextUpdateId).toBe(21); // the update is still consumed
  });

  it("honors commands mentioning this bot regardless of case", () => {
    const result = applyTelegramUpdates(
      { nextUpdateId: null, updatedAt: NOW, subscribers: [] },
      [
        {
          update_id: 1,
          message: {
            message_id: 1,
            chat: { id: 123, type: "private", first_name: "Ada" },
            text: "/start@BAROMETERBOT",
          },
        },
      ],
      NOW,
      "BarometerBot",
    );

    expect(result.registry.subscribers[0]?.status).toBe("active");
    expect(result.confirmations).toHaveLength(1);
  });
});

describe("syncTelegramSubscriptions", () => {
  it("polls Telegram, persists subscribers privately, and writes public config", async () => {
    const store = new MemoryStore();
    const fetch: TelegramFetchLike = vi.fn(async (url) => {
      if (url.endsWith("/getUpdates")) {
        return okJson({
          ok: true,
          result: [
            {
              update_id: 1,
              message: {
                message_id: 1,
                chat: { id: 123, type: "private", first_name: "Ada" },
                text: "/start barometer",
              },
            },
          ],
        });
      }
      return okJson({ ok: true, result: { message_id: 2 } });
    });

    await syncTelegramSubscriptions(
      store,
      {
        botToken: "123:secret-token",
        botUsername: "BarometerBot",
        fetch,
      },
      NOW,
    );

    const privateFile = await store.readJson(
      "private/telegram-subscribers.json",
      TelegramSubscribersFileSchema,
      null as never,
    );
    expect(privateFile.nextUpdateId).toBe(2);
    expect(privateFile.subscribers[0]).toMatchObject({ chatId: "123", status: "active" });

    const publicConfig = await store.readJson(
      PUBLIC_SUBSCRIBE_CONFIG_KEY,
      TelegramSubscribeConfigSchema,
      null as never,
    );
    expect(publicConfig).toEqual({
      enabled: true,
      botUsername: "BarometerBot",
      subscriberCount: 1,
      updatedAt: NOW,
    });
    expect(vi.mocked(fetch).mock.calls.map((call) => call[0])).toEqual([
      "https://api.telegram.org/bot123:secret-token/getUpdates",
      "https://api.telegram.org/bot123:secret-token/sendMessage",
    ]);
  });

  it("propagates a failed private read without overwriting the registry", async () => {
    // A transient S3 error must never be persisted as an empty registry — that
    // would permanently wipe every subscriber (updates Telegram has already
    // confirmed cannot be re-fetched).
    const existing = {
      nextUpdateId: 10,
      updatedAt: "2026-07-05T11:00:00.000Z",
      subscribers: [
        {
          chatId: "123456789",
          chatType: "private" as const,
          status: "active" as const,
          subscribedAt: "2026-07-05T11:00:00.000Z",
          lastSeenAt: "2026-07-05T11:00:00.000Z",
        },
      ],
    };
    const store = new MemoryStore();
    await store.writeJson("private/telegram-subscribers.json", existing, "no-store");
    const flaky = Object.create(store) as MemoryStore;
    flaky.readJsonStrict = async () => {
      throw new Error("S3 throttled");
    };
    const fetch: TelegramFetchLike = vi.fn(async () => okJson({ ok: true, result: [] }));

    await expect(
      syncTelegramSubscriptions(flaky, { botToken: "123:secret-token", botUsername: "BarometerBot", fetch }, NOW),
    ).rejects.toThrow("S3 throttled");

    expect(await store.readJson("private/telegram-subscribers.json", TelegramSubscribersFileSchema, null as never)).toEqual(
      existing,
    );
  });

  it("writes a disabled public config when subscriptions are off", async () => {
    const store = new MemoryStore();

    await syncTelegramSubscriptions(store, null, NOW);

    expect(await store.readJson(PUBLIC_SUBSCRIBE_CONFIG_KEY, TelegramSubscribeConfigSchema, null as never)).toEqual({
      enabled: false,
      botUsername: null,
      subscriberCount: 0,
      updatedAt: NOW,
    });
  });
});

describe("syncTelegramSubscriptionsSafe", () => {
  // The subscription sync is an optional feature. No failure in it — config
  // parsing, Telegram, or S3 — may ever abort the core monitoring run.
  it("swallows and logs a malformed bot username instead of throwing", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const store = new MemoryStore();

    await expect(
      syncTelegramSubscriptionsSafe(
        store,
        { TELEGRAM_SUBSCRIPTIONS_ENABLED: "true", TELEGRAM_BOT_TOKEN: "123:t", TELEGRAM_BOT_USERNAME: "bad" },
        NOW,
      ),
    ).resolves.toBeUndefined();

    expect(spy).toHaveBeenCalledWith(expect.stringContaining("telegram_subscription_sync_failed"));
    spy.mockRestore();
  });

  it("swallows and logs a failed private read instead of throwing", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const store = new MemoryStore();
    store.readJsonStrict = async () => {
      throw new Error("S3 throttled");
    };
    const fetch: TelegramFetchLike = vi.fn(async () => okJson({ ok: true, result: [] }));

    await expect(
      syncTelegramSubscriptionsSafe(
        store,
        { TELEGRAM_SUBSCRIPTIONS_ENABLED: "true", TELEGRAM_BOT_TOKEN: "123:t", TELEGRAM_BOT_USERNAME: "BarometerBot" },
        NOW,
        fetch,
      ),
    ).resolves.toBeUndefined();

    expect(spy).toHaveBeenCalledWith(expect.stringContaining("telegram_subscription_sync_failed"));
    spy.mockRestore();
  });
});

describe("applyTelegramUpdates provider filters", () => {
  const registry = { nextUpdateId: null, updatedAt: NOW, subscribers: [] };
  const providerIds = ["aws", "cloudflare", "github"];

  function subscribeMessage(text: string) {
    return [
      {
        update_id: 1,
        message: {
          message_id: 1,
          chat: { id: 42, type: "private" as const, first_name: "Ada" },
          text,
        },
      },
    ];
  }

  it("stores a provider filter from /subscribe with args (comma or space separated)", () => {
    const result = applyTelegramUpdates(registry, subscribeMessage("/subscribe aws, Cloudflare"), NOW, "BarometerBot", providerIds);
    expect(result.registry.subscribers[0]!.providers).toEqual(["aws", "cloudflare"]);
    expect(result.confirmations[0]!.text).toContain("for: aws, cloudflare");
    expect(result.confirmations[0]!.text).toContain("Storm-front notices");
  });

  it("treats /start arguments as deep-link payloads rather than provider filters", () => {
    const result = applyTelegramUpdates(
      registry,
      subscribeMessage("/start barometer"),
      NOW,
      "BarometerBot",
      providerIds,
    );
    expect(result.registry.subscribers[0]!.providers).toBeUndefined();
    expect(result.confirmations[0]!.text).not.toContain("Ignored unknown providers");
    expect(result.confirmations[0]!.text).not.toContain("Available:");
  });

  it("names unknown providers in the confirmation and keeps only the valid ones", () => {
    const result = applyTelegramUpdates(registry, subscribeMessage("/subscribe aws nope"), NOW, "BarometerBot", providerIds);
    expect(result.registry.subscribers[0]!.providers).toEqual(["aws"]);
    expect(result.confirmations[0]!.text).toContain("Ignored unknown providers: nope");
  });

  it("all-unknown args fall back to a full subscription and list what's available", () => {
    const result = applyTelegramUpdates(registry, subscribeMessage("/subscribe nope1 nope2"), NOW, "BarometerBot", providerIds);
    expect(result.registry.subscribers[0]!.providers).toBeUndefined();
    expect(result.confirmations[0]!.text).toContain("Available: aws, cloudflare, github");
  });

  it("a bare /subscribe resets an existing filter to everything", () => {
    const first = applyTelegramUpdates(registry, subscribeMessage("/subscribe aws"), NOW, "BarometerBot", providerIds);
    const second = applyTelegramUpdates(first.registry, subscribeMessage("/subscribe"), NOW, "BarometerBot", providerIds);
    expect(second.registry.subscribers[0]!.providers).toBeUndefined();
  });

  it("registry entries with filters round-trip the schema", () => {
    const result = applyTelegramUpdates(registry, subscribeMessage("/subscribe aws"), NOW, "BarometerBot", providerIds);
    expect(() => TelegramSubscribersFileSchema.parse(result.registry)).not.toThrow();
  });
});
