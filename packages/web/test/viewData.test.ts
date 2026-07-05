import { describe, expect, it } from "vitest";
import type { SummaryFile, SummaryProvider } from "@barometer/types";
import { overallForView, providersForView } from "../src/viewData.js";
import type { ViewPrefs } from "../src/viewPrefs.js";

function provider(id: string, us: SummaryProvider["status"], global: SummaryProvider["status"]): SummaryProvider {
  return {
    id,
    displayName: id.toUpperCase(),
    status: us,
    statusByScope: { us, global },
    activeIncidents: [],
    checkedAt: "2026-07-05T12:00:00.000Z",
    sourceUrl: `https://status.${id}.example`,
    uptime: { "24h": null, "7d": null, "30d": null, "90d": null },
  };
}

function summaryOf(providers: SummaryProvider[]): SummaryFile {
  return {
    overall: {
      status: "operational",
      label: "Fair — all clear (high pressure)",
      providersOperational: providers.length,
      providersTotal: providers.length,
      generatedAt: "2026-07-05T12:00:00.000Z",
    },
    providers,
    generatedAt: "2026-07-05T12:00:00.000Z",
  };
}

const GLOBAL_STACK: ViewPrefs = { scope: "global", stackMode: "stack", stack: ["gcp"] };

describe("overallForView", () => {
  it("respects the selected scope in My-stack mode", () => {
    // gcp is fine in the US but in a major outage globally. With Global scope
    // selected the card shows the outage — the headline must agree, not
    // silently recompute the US reading.
    const summary = summaryOf([provider("gcp", "operational", "major_outage"), provider("aws", "operational", "operational")]);
    const providers = providersForView(summary, GLOBAL_STACK);

    const overall = overallForView(summary, providers, GLOBAL_STACK);

    expect(overall.status).toBe("major_outage");
  });

  it("respects the selected scope when falling back without precomputed readings", () => {
    // Older summary.json files have no overallByScope; the fallback must still
    // honor the selected scope rather than defaulting to the US reading.
    const summary = summaryOf([provider("gcp", "operational", "degraded")]);
    const view: ViewPrefs = { scope: "global", stackMode: "all", stack: [] };
    const providers = providersForView(summary, view);

    const overall = overallForView(summary, providers, view);

    expect(overall.status).toBe("degraded");
  });
});

describe("providersForView", () => {
  it("rewrites each provider's status for the selected scope and filters to the stack", () => {
    const summary = summaryOf([provider("gcp", "operational", "major_outage"), provider("aws", "operational", "operational")]);

    const providers = providersForView(summary, GLOBAL_STACK);

    expect(providers.map((p) => p.id)).toEqual(["gcp"]);
    expect(providers[0]?.status).toBe("major_outage");
  });
});
