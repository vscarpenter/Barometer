import { describe, expect, it, vi } from "vitest";
import { getTelegramUpdates, sendTelegramMessage, type TelegramFetchLike } from "../src/telegram.js";

function okJson(body: unknown): Awaited<ReturnType<TelegramFetchLike>> {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => "",
  };
}

// The engine's other egress goes through fetchWithRetry's AbortController; the
// Telegram calls run ahead of the status pipeline inside a 60s Lambda, so a
// hung api.telegram.org connection without a client-side bound would burn the
// whole run. Both calls must carry an abort signal.
describe("Telegram fetch timeouts", () => {
  it("getUpdates passes an abort signal so a hung connection cannot stall the run", async () => {
    const fetch: TelegramFetchLike = vi.fn(async () => okJson({ ok: true, result: [] }));

    await getTelegramUpdates({ botToken: "123:t", offset: null, fetch });

    const [, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("sendMessage passes an abort signal so a hung connection cannot stall the run", async () => {
    const fetch: TelegramFetchLike = vi.fn(async () => okJson({ ok: true }));

    await sendTelegramMessage({ botToken: "123:t", chatId: "1", text: "hi", fetch });

    const [, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});
