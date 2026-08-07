import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { SummaryFile } from "@barometer/types";

/**
 * Smoke + behavior tests for the embed entrypoint (same pattern as
 * main.smoke.test.ts: evaluate the module the way the browser does).
 */

const summary: SummaryFile = {
  overall: {
    status: "degraded",
    label: "Changeable",
    providersOperational: 15,
    providersTotal: 17,
    generatedAt: "2026-08-07T12:00:00.000Z",
    stormFront: { providersDown: 3, providerIds: ["a", "b", "c"] },
  },
  providers: [
    {
      id: "aws",
      displayName: "AWS",
      status: "operational",
      activeIncidents: [],
      checkedAt: "2026-08-07T12:00:00.000Z",
      sourceUrl: "https://aws",
      uptime: { "24h": 100, "7d": null, "30d": null, "90d": null },
    },
    {
      id: "github",
      displayName: "GitHub",
      status: "major_outage",
      activeIncidents: [],
      checkedAt: "2026-08-07T12:00:00.000Z",
      sourceUrl: "https://github",
      uptime: { "24h": 90, "7d": null, "30d": null, "90d": null },
    },
  ],
  generatedAt: "2026-08-07T12:00:00.000Z",
};

describe("embed.ts entrypoint", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="embed" class="embed"></div>';
    document.documentElement.removeAttribute("data-theme");
    vi.useFakeTimers();
    vi.resetModules();
    window.history.replaceState(null, "", "/embed.html");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("renders the reading, provider dots, storm line, and backlink from summary.json", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => summary })),
    );
    await import("../src/embed.js");
    await vi.waitFor(() => {
      expect(document.querySelector(".embed__word")?.textContent).toBe("Changeable");
    });
    expect(document.querySelector(".embed__count")?.textContent).toContain("15 of 17");
    const dots = document.querySelectorAll<HTMLElement>(".embed__dot");
    expect(dots).toHaveLength(2);
    expect(dots[1]!.getAttribute("aria-label")).toBe("GitHub: Major outage");
    const stormLine = document.querySelector<HTMLElement>(".embed__storm");
    expect(stormLine?.hidden).toBe(false);
    expect(stormLine?.textContent).toContain("Storm front: 3 providers");
    const link = document.querySelector<HTMLAnchorElement>(".embed__link");
    expect(link?.href).toBe("https://barometer.vinny.dev/");
    expect(link?.rel).toContain("noopener");
  });

  it("shows a visible error state when the feed is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    await import("../src/embed.js");
    await vi.waitFor(() => {
      expect(document.querySelector(".embed__word")?.textContent).toBe("Barometer unavailable");
    });
  });

  it("honors ?theme=dark without touching localStorage", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    window.history.replaceState(null, "", "/embed.html?theme=dark");
    await import("../src/embed.js");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });
});
