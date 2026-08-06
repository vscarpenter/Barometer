import { describe, it, expect } from "vitest";
import { incidentTitle, incidentTag, regionTag, impactLabel, incidentStatusPhrase } from "../src/render/incident.js";

describe("impactLabel", () => {
  it("maps the impact enum to plain phrases", () => {
    expect(impactLabel("none")).toBe("No stated impact");
    expect(impactLabel("minor")).toBe("Minor impact");
    expect(impactLabel("major")).toBe("Major impact");
    expect(impactLabel("critical")).toBe("Critical impact");
  });
});

describe("incidentStatusPhrase", () => {
  it("maps known vendor lifecycle labels to plain phrases", () => {
    expect(incidentStatusPhrase("investigating")).toBe("investigating");
    expect(incidentStatusPhrase("identified")).toBe("cause identified");
    expect(incidentStatusPhrase("monitoring")).toBe("monitoring the fix");
    expect(incidentStatusPhrase("resolved")).toBe("resolved");
  });
  it("passes unknown labels through untouched (feeds are free-form)", () => {
    expect(incidentStatusPhrase("weird_state")).toBe("weird_state");
  });
});

describe("incidentTitle", () => {
  it("links an http(s) url in a new tab", () => {
    const node = incidentTitle("Edge errors", "https://x/i1");
    expect(node.tagName.toLowerCase()).toBe("a");
    const link = node as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("https://x/i1");
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noreferrer");
    expect(link.textContent).toBe("Edge errors");
  });
  it("renders unsafe urls as plain text (no clickable link)", () => {
    const node = incidentTitle("Edge errors", "javascript:alert(1)");
    expect(node.tagName.toLowerCase()).toBe("span");
    expect(node.textContent).toBe("Edge errors");
  });
});

describe("regionTag", () => {
  it("returns null when there are no regions", () => {
    expect(regionTag(undefined, true)).toBeNull();
    expect(regionTag([], true)).toBeNull();
  });
  it("lists the regions plainly when the incident is counted", () => {
    expect(regionTag(["us-east-1"], true)?.textContent).toBe("us-east-1");
  });
  it("annotates an uncounted (non-US) incident", () => {
    expect(regionTag(["asia-south2"], false)?.textContent?.toLowerCase()).toContain("not counted");
  });
  it("explains the not-counted annotation with a tooltip", () => {
    const title = regionTag(["asia-south2"], false)?.title.toLowerCase() ?? "";
    expect(title).toContain("us"); // tells the reader it's outside the US scope
    expect(title.length).toBeGreaterThan(10);
  });
  it("labels the counted regions with a tooltip", () => {
    expect((regionTag(["us-east-1"], true)?.title.length ?? 0)).toBeGreaterThan(0);
  });
});

describe("incidentTag interactive variant (dialog contexts)", () => {
  const limited = { regions: undefined, relevance: "limited" as const, relevanceReason: "Only affects the FedRAMP workspace" };

  it("becomes a disclosure button whose panel carries the explanation", () => {
    const tag = incidentTag(limited, false, "us", true);
    const trigger = tag?.querySelector("button");
    expect(trigger?.textContent).toContain("not counted");
    trigger!.click();
    const panel = tag?.querySelector<HTMLElement>(".tip__panel");
    expect(panel?.hidden).toBe(false);
    expect(panel?.textContent).toContain("FedRAMP");
  });

  it("explains the outside-US rule for region tags", () => {
    const tag = incidentTag({ regions: ["asia-south2"] }, false, "us", true);
    tag?.querySelector("button")!.click();
    expect(tag?.querySelector(".tip__panel")?.textContent?.toLowerCase()).toContain("us");
  });

  it("stays a plain span inside card tiles (no button nested in a role=button tile)", () => {
    const tag = incidentTag(limited, false, "us");
    expect(tag?.querySelector("button")).toBeNull();
    expect(tag?.tagName.toLowerCase()).toBe("span");
  });
});
