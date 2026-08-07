import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { ProviderSnapshotSchema } from "@barometer/types";
import { SlackAdapter } from "../src/adapters/slack.js";
import type { AdapterDeps, ProviderConfig } from "../src/adapters/types.js";
import type { FetchResult } from "../src/http.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => readFileSync(join(here, "..", "fixtures", name), "utf8");

const NOW = "2026-08-07T16:00:00.000Z";

function deps(body: string, status = 200): AdapterDeps {
  const fetch = (async (): Promise<FetchResult> => ({ status, body, etag: null })) as AdapterDeps["fetch"];
  return { fetch, now: () => NOW };
}

const config: ProviderConfig = {
  id: "slack",
  displayName: "Slack",
  type: "slack",
  url: "https://slack-status.com/api/v2.0.0/current",
};

describe("SlackAdapter", () => {
  it("maps an empty active_incidents list to operational", async () => {
    const snap = await new SlackAdapter(config, deps(fixture("slack-healthy.json"))).fetchSnapshot();
    expect(snap.status).toBe("operational");
    expect(snap.statusByScope).toEqual({ us: "operational", global: "operational" });
    expect(snap.activeIncidents).toEqual([]);
    expect(snap.id).toBe("slack");
    expect(snap.checkedAt).toBe(NOW);
    expect(snap.sourceUrl).toBe("https://slack-status.com/api/v2.0.0/current");
  });

  it("maps an active incident to degraded and skips notices", async () => {
    const snap = await new SlackAdapter(config, deps(fixture("slack-incident.json"))).fetchSnapshot();
    expect(snap.status).toBe("degraded");
    expect(snap.statusByScope).toEqual({ us: "degraded", global: "degraded" });
    // The notice (id 1547) is informational: not listed, not counted.
    expect(snap.activeIncidents).toHaveLength(1);
    const inc = snap.activeIncidents[0]!;
    expect(inc.id).toBe("1546");
    expect(inc.title).toBe("Some users are having trouble sending messages");
    expect(inc.impact).toBe("minor");
    expect(inc.url).toBe("https://slack-status.com/2026-08/7a1cca8c86cd2612");
    expect(inc.startedAt).toBe("2026-08-07T09:12:00-05:00");
    expect(inc.components).toEqual(["Messaging", "Apps/Integrations/APIs"]);
  });

  it("maps an active outage to major_outage with critical impact", async () => {
    const snap = await new SlackAdapter(config, deps(fixture("slack-outage.json"))).fetchSnapshot();
    expect(snap.status).toBe("major_outage");
    expect(snap.activeIncidents[0]!.impact).toBe("critical");
  });

  it("a notice alone leaves the provider operational", async () => {
    const body = JSON.stringify({
      status: "active",
      active_incidents: [
        { id: 9, title: "Advance notice: weekend maintenance", type: "notice", status: "active" },
      ],
    });
    const snap = await new SlackAdapter(config, deps(body)).fetchSnapshot();
    expect(snap.status).toBe("operational");
    expect(snap.activeIncidents).toEqual([]);
  });

  it("keeps the US reading operational when the only outage is positively non-US", async () => {
    const body = JSON.stringify({
      status: "active",
      active_incidents: [
        {
          id: 11,
          title: "Connection problems for workspaces in Europe (eu-west-1)",
          type: "outage",
          status: "active",
          url: "https://slack-status.com/2026-08/eu",
        },
      ],
    });
    const snap = await new SlackAdapter(config, deps(body)).fetchSnapshot();
    expect(snap.status).toBe("operational");
    expect(snap.statusByScope).toEqual({ us: "operational", global: "major_outage" });
    expect(snap.activeIncidents).toHaveLength(1); // still visible on the tile
  });

  it("defaults a missing incident url to the public status site", async () => {
    const body = JSON.stringify({
      status: "active",
      active_incidents: [{ id: 12, title: "Search is slow", type: "incident" }],
    });
    const snap = await new SlackAdapter(config, deps(body)).fetchSnapshot();
    expect(snap.activeIncidents[0]!.url).toBe("https://slack-status.com/");
    expect(snap.activeIncidents[0]!.startedAt).toBe(NOW);
  });

  it("degrades to unknown on a malformed body", async () => {
    const snap = await new SlackAdapter(config, deps("<html>maintenance page</html>")).fetchSnapshot();
    expect(snap.status).toBe("unknown");
    expect(snap.activeIncidents).toEqual([]);
  });

  it("degrades to unknown on a non-200 response", async () => {
    const snap = await new SlackAdapter(config, deps("", 503)).fetchSnapshot();
    expect(snap.status).toBe("unknown");
  });

  it("degrades to unknown when fetch throws", async () => {
    const throwing: AdapterDeps = {
      fetch: async () => {
        throw new Error("network down");
      },
      now: () => NOW,
    };
    const snap = await new SlackAdapter(config, throwing).fetchSnapshot();
    expect(snap.status).toBe("unknown");
  });

  it("reuses the previous snapshot on 304 and records the etag", async () => {
    const previous = {
      id: "slack",
      displayName: "Slack",
      status: "operational" as const,
      statusByScope: { us: "operational" as const, global: "operational" as const },
      activeIncidents: [],
      checkedAt: "2026-08-07T15:55:00.000Z",
      sourceUrl: config.url,
    };
    const fetch = (async (): Promise<FetchResult> => ({ status: 304, body: "", etag: "abc" })) as AdapterDeps["fetch"];
    let recorded: string | null = null;
    const snap = await new SlackAdapter(config, { fetch, now: () => NOW }).fetchSnapshot({
      etag: "abc",
      previousSnapshot: previous,
      recordEtag: (etag) => {
        recorded = etag;
      },
    });
    expect(snap.status).toBe("operational");
    expect(snap.checkedAt).toBe(NOW);
    expect(recorded).toBe("abc");
  });

  it("every fixture output validates against the ProviderSnapshot contract", async () => {
    for (const name of ["slack-healthy.json", "slack-incident.json", "slack-outage.json"]) {
      const snap = await new SlackAdapter(config, deps(fixture(name))).fetchSnapshot();
      expect(() => ProviderSnapshotSchema.parse(snap)).not.toThrow();
    }
  });
});
