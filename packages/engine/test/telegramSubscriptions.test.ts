import { describe, expect, it, vi } from "vitest";
import { TelegramSubscribeConfigSchema, TelegramSubscribersFileSchema } from "@barometer/types";
import { MemoryStore } from "../src/store/memory.js";
import {
  applyTelegramUpdates,
  normalizeBotUsername,
  PUBLIC_SUBSCRIBE_CONFIG_KEY,
  syncTelegramSubscriptions,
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
          update_id: 618717790,
          message: {
            message_id: 1,
            chat: {
              id: 8504470004,
              type: "private",
              first_name: "Vinny",
              last_name: "Carpenter",
              username: "vscarpentercb",
            },
            text: "/start",
          },
        },
      ],
      NOW,
    );

    expect(result.registry.nextUpdateId).toBe(618717791);
    expect(result.registry.subscribers).toEqual([
      {
        chatId: "8504470004",
        chatType: "private",
        status: "active",
        subscribedAt: NOW,
        lastSeenAt: NOW,
        unsubscribedAt: null,
        firstName: "Vinny",
        lastName: "Carpenter",
        username: "vscarpentercb",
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
            chatId: "8504470004",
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
            chat: { id: 8504470004, type: "private", first_name: "Vinny" },
            text: "/stop",
          },
        },
      ],
      NOW,
    );

    expect(result.registry.nextUpdateId).toBe(21);
    expect(result.registry.subscribers[0]).toMatchObject({
      chatId: "8504470004",
      status: "unsubscribed",
      subscribedAt: "2026-07-05T11:00:00.000Z",
      unsubscribedAt: NOW,
    });
    expect(result.confirmations[0]?.text).toContain("unsubscribed");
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
