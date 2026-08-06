import { describe, it, expect, beforeEach } from "vitest";
import type { OverallReading } from "@barometer/types";
import { createAmbient, drawFaviconDataUrl } from "../src/render/ambient.js";

const DEFAULT_TITLE = "Barometer — Internet Health";
const ICON_HREF = "data:image/svg+xml,original";

function overall(status: OverallReading["status"], label: string): OverallReading {
  return { status, label, providersOperational: 8, providersTotal: 9, generatedAt: "2026-08-06T00:00:00.000Z" };
}

beforeEach(() => {
  // Order matters: replacing head.innerHTML destroys the <title> element that
  // the document.title setter creates, so the icon link goes in first.
  document.head.innerHTML = `<link rel="icon" href="${ICON_HREF}" />`;
  document.title = DEFAULT_TITLE;
});

describe("createAmbient", () => {
  it("prefixes the tab title with the weather word only when the reading is down", () => {
    const ambient = createAmbient();
    ambient.update(overall("partial_outage", "Unsettled"));
    expect(document.title).toBe("Unsettled — Barometer");
    ambient.update(overall("operational", "Fair — all clear (high pressure)"));
    expect(document.title).toBe(DEFAULT_TITLE);
  });

  it("stays calm for the excluded hold states (maintenance, unknown)", () => {
    const ambient = createAmbient();
    ambient.update(overall("maintenance", "Scheduled maintenance"));
    expect(document.title).toBe(DEFAULT_TITLE);
    ambient.update(overall("unknown", "Reading unavailable"));
    expect(document.title).toBe(DEFAULT_TITLE);
  });

  it("restores the default title when the reading disappears", () => {
    const ambient = createAmbient();
    ambient.update(overall("major_outage", "Stormy"));
    expect(document.title).toBe("Stormy — Barometer");
    ambient.update(null);
    expect(document.title).toBe(DEFAULT_TITLE);
  });

  it("leaves the favicon untouched when canvas drawing is unavailable (jsdom)", () => {
    const ambient = createAmbient();
    ambient.update(overall("major_outage", "Stormy"));
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    expect(link?.getAttribute("href")).toBe(ICON_HREF);
  });
});

describe("drawFaviconDataUrl", () => {
  it("returns null rather than drawing with missing tokens or no canvas", () => {
    // jsdom has neither a 2D context nor computed custom properties; the guard
    // must fail closed so the static icon persists.
    expect(drawFaviconDataUrl("major_outage")).toBeNull();
  });
});
