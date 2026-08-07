import { describe, it, expect } from "vitest";
import type { IncidentsFile, SummaryFile } from "@barometer/types";
import {
  renderBadgeSvg,
  renderIncidentsAtom,
  renderProviderIncidentsAtom,
  renderProviderBadgeSvg,
  shieldForOverall,
  shieldForProvider,
} from "../src/publicOutputs.js";

const summary: SummaryFile = {
  overall: {
    status: "degraded",
    label: "Changeable",
    providersOperational: 10,
    providersTotal: 11,
    generatedAt: "2026-07-05T12:00:00.000Z",
  },
  providers: [],
  generatedAt: "2026-07-05T12:00:00.000Z",
};

const incidents: IncidentsFile = {
  incidents: [
    {
      key: "openai:a",
      providerId: "openai",
      providerName: "OpenAI & Co",
      title: "FedRAMP <workspace> issue",
      impact: "minor",
      url: "javascript:alert(1)",
      relevance: "limited",
      regions: ["us-east-1"],
      firstSeen: "2026-07-05T10:00:00.000Z",
      lastSeen: "2026-07-05T10:05:00.000Z",
      resolvedAt: null,
    },
  ],
};

describe("public outputs", () => {
  it("renders a compact SVG badge with escaped labels", () => {
    const svg = renderBadgeSvg(summary);
    expect(svg).toContain("<svg");
    expect(svg).toContain("Changeable 10/11");
    expect(svg).toContain("#9a6c12");
  });

  it("renders an Atom feed with escaped text and safe links", () => {
    const atom = renderIncidentsAtom(incidents, summary.generatedAt);
    expect(atom).toContain("<feed");
    expect(atom).toContain("OpenAI &amp; Co");
    expect(atom).toContain("FedRAMP &lt;workspace&gt; issue");
    expect(atom).not.toContain("javascript:");
    expect(atom).toContain("https://barometer.vinny.dev/archive.html");
    expect(atom).toContain("Limited scope");
  });
});

describe("renderProviderIncidentsAtom", () => {
  it("contains only the named provider's records with a per-provider feed id", () => {
    const atom = renderProviderIncidentsAtom(incidents, "openai", "OpenAI", "2026-08-07T12:00:00.000Z");
    expect(atom).toContain("https://barometer.vinny.dev/history/incidents/openai.atom");
    expect(atom).toContain("Barometer incident archive — OpenAI");
    expect(atom).toContain("<entry>");
    // The unsafe vendor URL is still filtered at the sink, like the global feed.
    expect(atom).not.toContain("javascript:");
  });

  it("renders a valid empty feed for a provider with no incidents yet", () => {
    const atom = renderProviderIncidentsAtom(incidents, "quiet", "Quiet Provider", "2026-08-07T12:00:00.000Z");
    expect(atom).toContain("<feed");
    expect(atom).toContain("Quiet Provider");
    expect(atom).not.toContain("<entry>");
  });
});

describe("provider badges and shields", () => {
  it("renders a per-provider badge naming the provider and its status", () => {
    const svg = renderProviderBadgeSvg("Cloudflare DNS (1.1.1.1)", "operational");
    expect(svg).toContain("Cloudflare DNS (1.1.1.1)");
    expect(svg).toContain("Operational");
    expect(svg).toContain("#15885c");
    expect(svg).toContain('aria-label="Cloudflare DNS (1.1.1.1): Operational"');
  });

  it("escapes markup in display names", () => {
    const svg = renderProviderBadgeSvg("Evil <script>", "unknown");
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt;");
  });

  it("builds the overall shields.io endpoint payload", () => {
    expect(shieldForOverall(summary)).toEqual({
      schemaVersion: 1,
      label: "barometer",
      message: "Changeable 10/11",
      color: "9a6c12",
    });
  });

  it("builds per-provider shield payloads with hash-free colors", () => {
    expect(shieldForProvider("GitHub", "major_outage")).toEqual({
      schemaVersion: 1,
      label: "GitHub",
      message: "Major outage",
      color: "bf3d37",
    });
  });
});
