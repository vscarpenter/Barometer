import { describe, expect, it } from "vitest";
import { TelegramSubscribersFileSchema, TelegramSubscribeConfigSchema } from "../src/telegram.js";

describe("Telegram schemas", () => {
  it("accepts a private subscriber registry", () => {
    expect(
      TelegramSubscribersFileSchema.safeParse({
        nextUpdateId: 618717792,
        updatedAt: "2026-07-05T12:00:00.000Z",
        subscribers: [
          {
            chatId: "8504470004",
            chatType: "private",
            status: "active",
            subscribedAt: "2026-07-05T12:00:00.000Z",
            lastSeenAt: "2026-07-05T12:05:00.000Z",
            firstName: "Vinny",
            username: "vscarpentercb",
          },
        ],
      }).success,
    ).toBe(true);
  });

  it("accepts the public subscribe config", () => {
    expect(
      TelegramSubscribeConfigSchema.safeParse({
        enabled: true,
        botUsername: "Barometer_vinny_dev_bot",
        subscriberCount: 1,
        updatedAt: "2026-07-05T12:00:00.000Z",
      }).success,
    ).toBe(true);
  });
});
