import { describe, it, expect } from "vitest";
import type { IncidentsFile } from "@barometer/types";
import { createArchivePage } from "../src/render/archivePage.js";

const archive: IncidentsFile = {
  incidents: [
    {
      key: "github:a",
      providerId: "github",
      providerName: "GitHub",
      title: "Actions outage",
      impact: "major",
      url: "https://x/a",
      regions: ["us-east-1"],
      firstSeen: "2026-06-25T10:00:00.000Z",
      lastSeen: "2026-06-25T11:00:00.000Z",
      resolvedAt: null,
    },
    {
      key: "openai:b",
      providerId: "openai",
      providerName: "OpenAI",
      title: "FedRAMP workspace issue",
      impact: "minor",
      url: "https://x/b",
      relevance: "limited",
      relevanceReason: "Limited match: fedramp",
      firstSeen: "2026-06-20T10:00:00.000Z",
      lastSeen: "2026-06-20T11:00:00.000Z",
      resolvedAt: "2026-06-20T12:00:00.000Z",
    },
  ],
};

describe("createArchivePage", () => {
  it("announces result-count changes to screen readers (persistent status region)", () => {
    const page = createArchivePage();
    // role=status from build time, so later count updates are announced in place.
    expect(page.element.querySelector(".archive__state")?.getAttribute("role")).toBe("status");
  });

  it("labels relevance in plain language, never the bare internal 'core'", () => {
    const page = createArchivePage();
    page.update(archive, false);
    expect(page.element.textContent).toContain("counted in reading");
    expect(page.element.textContent).toContain("limited scope — not counted");
    expect(page.element.textContent).not.toMatch(/\bcore\b/);
  });

  it("renders active and resolved incidents", () => {
    const page = createArchivePage();
    page.update(archive, false);
    expect(page.element.textContent).toContain("Actions outage");
    expect(page.element.textContent).toContain("FedRAMP workspace issue");
    expect(page.element.textContent).toContain("2 incidents");
  });

  it("filters by state buttons", () => {
    const page = createArchivePage();
    page.update(archive, false);
    page.element.querySelectorAll<HTMLButtonElement>(".archive__filter")[1]!.click();
    expect(page.element.textContent).toContain("Actions outage");
    expect(page.element.textContent).not.toContain("FedRAMP workspace issue");
    expect(page.element.querySelector('[aria-pressed="true"]')?.textContent).toBe("Active");
  });

  it("searches provider/title/metadata", () => {
    const page = createArchivePage();
    page.update(archive, false);
    const search = page.element.querySelector<HTMLInputElement>(".archive__search")!;
    search.value = "fedramp";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    expect(page.element.textContent).toContain("FedRAMP workspace issue");
    expect(page.element.textContent).not.toContain("Actions outage");
    expect(page.element.textContent).toContain("Limited match: fedramp");
  });

  it("shows a visible load failure", () => {
    const page = createArchivePage();
    page.update(null, true);
    expect(page.element.textContent).toContain("Could not load");
  });
});
