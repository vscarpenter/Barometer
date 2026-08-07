// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import type { SummaryProvider } from "@barometer/types";
import { p95, renderLatencyLine } from "../src/render/latency.js";
import { renderCard } from "../src/render/card.js";

describe("p95", () => {
  it("needs at least five samples", () => {
    expect(p95([10, 20, 30, 40])).toBeNull();
  });

  it("takes the 95th percentile of the sorted series", () => {
    const series = Array.from({ length: 20 }, (_, i) => i + 1); // 1..20
    expect(p95(series)).toBe(19);
  });
});

describe("renderLatencyLine", () => {
  it("returns null with no samples (status-page tiles stay untouched)", () => {
    expect(renderLatencyLine([])).toBeNull();
  });

  it("shows the current answer time, and p95 once there is enough history", () => {
    const short = renderLatencyLine([24, 31])!;
    expect(short.textContent).toContain("31 ms now");
    expect(short.textContent).not.toContain("p95");

    const long = renderLatencyLine([20, 22, 24, 90, 26, 24])!;
    expect(long.textContent).toContain("24 ms now");
    expect(long.textContent).toContain("p95 90 ms");
  });

  it("draws the trend polyline only when two or more points exist", () => {
    expect(renderLatencyLine([24])!.querySelector("svg")).toBeNull();
    const line = renderLatencyLine([24, 31, 28])!;
    const svg = line.querySelector("svg.card__latency-trend");
    expect(svg).not.toBeNull();
    expect(svg!.getAttribute("aria-hidden")).toBe("true");
    expect(svg!.querySelector("polyline")!.getAttribute("points")).toContain("0,");
  });

  it("carries the single-vantage-point honesty note", () => {
    expect(renderLatencyLine([24, 31])!.title).toContain("one vantage point");
  });
});

describe("card latency integration", () => {
  const probe: SummaryProvider = {
    id: "cloudflare-dns",
    displayName: "Cloudflare DNS (1.1.1.1)",
    status: "operational",
    activeIncidents: [],
    checkedAt: "2026-08-07T12:00:00.000Z",
    sourceUrl: "https://1.1.1.1/dns-query",
    uptime: { "24h": 100, "7d": null, "30d": null, "90d": null },
  };

  it("probe tiles show the latency line; tiles without samples do not", () => {
    const withLatency = renderCard(probe, [], undefined, "us", [24, 26, 25]);
    expect(withLatency.querySelector(".card__latency")).not.toBeNull();

    const without = renderCard(probe, [], undefined, "us", []);
    expect(without.querySelector(".card__latency")).toBeNull();
  });
});
