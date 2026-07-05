import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

describe("subscribe.ts entrypoint", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="subscribe"></div>';
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          enabled: true,
          botUsername: "Barometer_vinny_dev_bot",
          subscriberCount: 1,
          updatedAt: "2026-07-05T12:00:00.000Z",
        }),
      })),
    );
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("mounts the subscribe shell with theme toggle and shared footer", async () => {
    await expect(import("../src/subscribe.js")).resolves.toBeDefined();
    expect(document.querySelector(".subscribe__title")?.textContent).toBe("Telegram alerts");
    expect(document.querySelector(".subscribe__nav .theme-toggle")).not.toBeNull();
    expect(document.querySelector<HTMLAnchorElement>('.subscribe-button--primary')?.href).toBe(
      "https://t.me/Barometer_vinny_dev_bot?start=barometer",
    );
    const footer = document.querySelector("footer.footer");
    expect(footer).not.toBeNull();
    expect(footer!.querySelector('a[href="/subscribe.html"]')?.getAttribute("aria-current")).toBe("page");
  });
});
