import { describe, expect, it } from "vitest";
import {
  SlackAppSecretSchema,
  SlackOAuthStateSchema,
  SlackSubscribeConfigSchema,
  SlackSubscriptionSchema,
} from "../src/slackSubscriptions.js";

describe("Slack subscription contracts", () => {
  it("accepts an active encrypted workspace/channel subscription", () => {
    expect(
      SlackSubscriptionSchema.parse({
        teamId: "T123",
        teamName: "Example",
        channelId: "C456",
        channelName: "internet-health",
        webhookCiphertext: "AQICAHciphertext",
        providers: ["aws", "cloudflare"],
        status: "active",
        installedAt: "2026-08-07T12:00:00.000Z",
        updatedAt: "2026-08-07T12:00:00.000Z",
      }),
    ).toMatchObject({ teamId: "T123", channelId: "C456", providers: ["aws", "cloudflare"] });
  });

  it("rejects a plaintext webhook URL where ciphertext belongs", () => {
    expect(() =>
      SlackSubscriptionSchema.parse({
        teamId: "T123",
        teamName: "Example",
        channelId: "C456",
        channelName: "internet-health",
        webhookCiphertext: "https://hooks.slack.com/services/T/B/secret",
        status: "active",
        installedAt: "2026-08-07T12:00:00.000Z",
        updatedAt: "2026-08-07T12:00:00.000Z",
      }),
    ).toThrow();
  });

  it("accepts a single-use OAuth state with epoch TTL", () => {
    expect(
      SlackOAuthStateSchema.parse({
        stateHash: "a".repeat(64),
        providers: ["github"],
        createdAt: "2026-08-07T12:00:00.000Z",
        expiresAt: 1_786_104_600,
      }),
    ).toMatchObject({ providers: ["github"] });
  });

  it("requires both Slack app secrets", () => {
    expect(() => SlackAppSecretSchema.parse({ clientSecret: "secret" })).toThrow();
  });

  it("validates the public config without exposing secrets", () => {
    const config = SlackSubscribeConfigSchema.parse({
      enabled: true,
      installPath: "/api/slack/install",
      providers: [{ id: "aws", displayName: "AWS" }],
    });
    expect(config).toEqual({
      enabled: true,
      installPath: "/api/slack/install",
      providers: [{ id: "aws", displayName: "AWS" }],
    });
  });
});

