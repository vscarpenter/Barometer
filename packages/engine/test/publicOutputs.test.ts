import { describe, it, expect } from "vitest";
import type { IncidentsFile, SummaryFile } from "@barometer/types";
import { renderBadgeSvg, renderIncidentsAtom } from "../src/publicOutputs.js";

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
