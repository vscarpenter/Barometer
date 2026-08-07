import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildSlackAuthorizeUrl,
  createOAuthState,
  hashOAuthState,
  parseInstallForm,
  parseSlackOAuthAccessResponse,
  verifySlackSignature,
} from "../src/slackOAuth.js";

const PROVIDERS = [
  { id: "aws", displayName: "AWS" },
  { id: "cloudflare", displayName: "Cloudflare" },
  { id: "github", displayName: "GitHub" },
];

describe("parseInstallForm", () => {
  it("uses no provider filter for all-provider subscriptions", () => {
    expect(parseInstallForm("scope=all", PROVIDERS)).toEqual({ providers: undefined });
  });

  it("deduplicates custom providers while retaining configured order", () => {
    expect(
      parseInstallForm("scope=custom&provider=github&provider=aws&provider=github", PROVIDERS),
    ).toEqual({ providers: ["aws", "github"] });
  });

  it("rejects custom scope with no selected provider", () => {
    expect(() => parseInstallForm("scope=custom", PROVIDERS)).toThrow("Select at least one provider");
  });

  it("rejects unknown provider ids at the server boundary", () => {
    expect(() => parseInstallForm("scope=custom&provider=aws&provider=attacker", PROVIDERS)).toThrow(
      "Unknown provider",
    );
  });

  it("rejects unsupported scope values", () => {
    expect(() => parseInstallForm("scope=everything", PROVIDERS)).toThrow("Invalid subscription scope");
  });
});

describe("Slack OAuth state", () => {
  it("returns a raw secret to the browser and stores only its SHA-256 hash", () => {
    const state = createOAuthState({
      providers: ["aws"],
      now: new Date("2026-08-07T12:00:00.000Z"),
      randomBytes: () => Buffer.from("01234567890123456789012345678901"),
    });

    expect(state.rawState).toBe("MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE");
    expect(state.record).toEqual({
      stateHash: hashOAuthState(state.rawState),
      providers: ["aws"],
      createdAt: "2026-08-07T12:00:00.000Z",
      expiresAt: 1_786_104_600,
    });
    expect(state.record.stateHash).not.toContain(state.rawState);
  });
});

describe("buildSlackAuthorizeUrl", () => {
  it("requests only incoming-webhook and binds state plus redirect URI", () => {
    const url = new URL(
      buildSlackAuthorizeUrl({
        clientId: "123.456",
        redirectUri: "https://barometer.vinny.dev/api/slack/oauth/callback",
        state: "opaque-state",
      }),
    );

    expect(url.origin + url.pathname).toBe("https://slack.com/oauth/v2/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "123.456",
      redirect_uri: "https://barometer.vinny.dev/api/slack/oauth/callback",
      scope: "incoming-webhook",
      state: "opaque-state",
    });
  });
});

describe("parseSlackOAuthAccessResponse", () => {
  it("extracts only the installation fields Barometer uses", () => {
    expect(
      parseSlackOAuthAccessResponse({
        ok: true,
        access_token: "xoxb-discarded",
        team: { id: "T123", name: "Example" },
        incoming_webhook: {
          channel: "internet-health",
          channel_id: "C456",
          configuration_url: "https://example.slack.com/apps/A123",
          url: "https://hooks.slack.com/services/T123/B456/secret",
        },
      }),
    ).toEqual({
      teamId: "T123",
      teamName: "Example",
      channelId: "C456",
      channelName: "internet-health",
      webhookUrl: "https://hooks.slack.com/services/T123/B456/secret",
    });
  });

  it("rejects an OAuth error without echoing sensitive fields", () => {
    expect(() => parseSlackOAuthAccessResponse({ ok: false, error: "invalid_code", access_token: "secret" })).toThrow(
      "Slack OAuth exchange failed: invalid_code",
    );
  });

  it("rejects a non-Slack webhook URL", () => {
    expect(() =>
      parseSlackOAuthAccessResponse({
        ok: true,
        team: { id: "T123", name: "Example" },
        incoming_webhook: {
          channel: "internet-health",
          channel_id: "C456",
          url: "https://attacker.example/webhook",
        },
      }),
    ).toThrow("valid Slack incoming webhook");
  });
});

describe("verifySlackSignature", () => {
  it("accepts a current, correctly signed raw request body", () => {
    const timestamp = "1786104000";
    const body = "type=url_verification&challenge=abc";
    const signature = `v0=${createHmac("sha256", "signing-secret").update(`v0:${timestamp}:${body}`).digest("hex")}`;

    expect(
      verifySlackSignature({
        body,
        timestamp,
        signature,
        signingSecret: "signing-secret",
        nowEpochSeconds: 1_786_104_020,
      }),
    ).toBe(true);
  });

  it("rejects stale and incorrectly signed requests", () => {
    expect(
      verifySlackSignature({
        body: "{}",
        timestamp: "1786103000",
        signature: "v0=bad",
        signingSecret: "signing-secret",
        nowEpochSeconds: 1_786_104_000,
      }),
    ).toBe(false);
  });
});

