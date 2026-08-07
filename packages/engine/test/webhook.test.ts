import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import {
  WebhookNotifier,
  SlackWebhookNotifier,
  DiscordWebhookNotifier,
  type WebhookFetchLike,
} from "../src/alerting/webhook.js";
import { buildNotifierFromEnv, CompositeNotifier } from "../src/alerting/notifier.js";
import type { Notification } from "../src/alerting/machine.js";

const NOW = "2026-08-07T12:00:00.000Z";

const outage: Notification = {
  kind: "outage",
  providerId: "cloudflare",
  displayName: "Cloudflare",
  status: "major_outage",
  incidentTitle: "Edge errors",
  incidentUrl: "https://www.cloudflarestatus.com/incidents/x",
};

const storm: Notification = {
  kind: "storm-front",
  providerId: "storm-front",
  displayName: "Storm front",
  status: "major_outage",
  providers: ["AWS", "Cloudflare", "GitHub"],
};

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: string;
}

function capture(status = 200): { fetch: WebhookFetchLike; calls: Captured[] } {
  const calls: Captured[] = [];
  const fetch: WebhookFetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body });
    return { ok: status >= 200 && status < 300, status };
  };
  return { fetch, calls };
}

describe("WebhookNotifier", () => {
  it("posts the full notification as JSON with a stamped sentAt", async () => {
    const { fetch, calls } = capture();
    await new WebhookNotifier({ url: "https://hooks.example.com/b", fetch, now: () => NOW }).send(outage);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://hooks.example.com/b");
    expect(JSON.parse(calls[0]!.body)).toEqual({
      event: "outage",
      providerId: "cloudflare",
      displayName: "Cloudflare",
      status: "major_outage",
      incidentTitle: "Edge errors",
      incidentUrl: "https://www.cloudflarestatus.com/incidents/x",
      sentAt: NOW,
    });
    expect(calls[0]!.headers["content-type"]).toBe("application/json");
    expect(calls[0]!.headers["x-barometer-signature"]).toBeUndefined();
  });

  it("signs the body with HMAC-SHA256 when a secret is configured", async () => {
    const { fetch, calls } = capture();
    await new WebhookNotifier({ url: "https://hooks.example.com/b", secret: "s3cret", fetch, now: () => NOW }).send(outage);

    const expected = `sha256=${createHmac("sha256", "s3cret").update(calls[0]!.body).digest("hex")}`;
    expect(calls[0]!.headers["x-barometer-signature"]).toBe(expected);
  });

  it("carries the storm provider list for storm notifications", async () => {
    const { fetch, calls } = capture();
    await new WebhookNotifier({ url: "https://hooks.example.com/b", fetch, now: () => NOW }).send(storm);
    expect(JSON.parse(calls[0]!.body).providers).toEqual(["AWS", "Cloudflare", "GitHub"]);
  });

  it("throws on a non-2xx response so CompositeNotifier can account for it", async () => {
    const { fetch } = capture(500);
    await expect(
      new WebhookNotifier({ url: "https://hooks.example.com/b", fetch, now: () => NOW }).send(outage),
    ).rejects.toThrow("HTTP 500");
  });
});

describe("SlackWebhookNotifier / DiscordWebhookNotifier", () => {
  it("Slack gets { text } in incoming-webhook format", async () => {
    const { fetch, calls } = capture();
    await new SlackWebhookNotifier({ url: "https://hooks.slack.com/services/x", fetch }).send(outage);
    const payload = JSON.parse(calls[0]!.body);
    expect(Object.keys(payload)).toEqual(["text"]);
    expect(payload.text).toContain("Cloudflare is reporting major_outage.");
    expect(payload.text).toContain("Incident: Edge errors");
  });

  it("Discord gets { content }, clamped to 2000 chars", async () => {
    const { fetch, calls } = capture();
    const longIncident: Notification = { ...outage, incidentTitle: "x".repeat(3000) };
    await new DiscordWebhookNotifier({ url: "https://discord.com/api/webhooks/x", fetch }).send(longIncident);
    const payload = JSON.parse(calls[0]!.body);
    expect(Object.keys(payload)).toEqual(["content"]);
    expect(payload.content.length).toBeLessThanOrEqual(2000);
  });
});

describe("buildNotifierFromEnv webhook wiring", () => {
  const baseEnv = { SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:1:topic" };

  it("stays SNS-only without webhook env vars", () => {
    expect(buildNotifierFromEnv(baseEnv)).not.toBeInstanceOf(CompositeNotifier);
  });

  it("adds each configured webhook channel and delivers through it", async () => {
    const { fetch, calls } = capture();
    const notifier = buildNotifierFromEnv(
      {
        ...baseEnv,
        ALERT_WEBHOOK_URL: "https://hooks.example.com/generic",
        SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/x",
        DISCORD_WEBHOOK_URL: "https://discord.com/api/webhooks/x",
      },
      { webhookFetch: fetch },
    );
    expect(notifier).toBeInstanceOf(CompositeNotifier);

    // SNS (first channel) throws in tests (no AWS); Composite treats it as a
    // partial failure while the three webhooks deliver.
    await notifier.send(outage);
    expect(calls.map((call) => call.url)).toEqual([
      "https://hooks.example.com/generic",
      "https://hooks.slack.com/services/x",
      "https://discord.com/api/webhooks/x",
    ]);
  });
});
