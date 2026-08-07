import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createSlackApiHandler, type SlackApiEvent, type SlackApiFetchLike } from "../src/slackApi.js";
import { hashOAuthState } from "../src/slackOAuth.js";
import { MemorySlackSubscriptionStore } from "../src/slackSubscriptionStore.js";
import type { SlackWebhookCipher } from "../src/slackSecrets.js";

const PROVIDERS = [
  { id: "aws", displayName: "AWS" },
  { id: "github", displayName: "GitHub" },
];
const NOW = new Date("2026-08-07T12:00:00.000Z");

class TestCipher implements SlackWebhookCipher {
  async encrypt(webhookUrl: string, teamId: string, channelId: string): Promise<string> {
    return Buffer.from(`${teamId}:${channelId}:${webhookUrl}`).toString("base64");
  }

  async decrypt(): Promise<string> {
    throw new Error("not used");
  }
}

function response(options: {
  ok?: boolean;
  status?: number;
  json?: unknown;
  text?: string;
  headers?: Record<string, string>;
} = {}) {
  const headers = new Map(Object.entries(options.headers ?? {}));
  return {
    ok: options.ok ?? true,
    status: options.status ?? 200,
    json: async () => options.json ?? {},
    text: async () => options.text ?? "",
    headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
  };
}

function event(method: string, rawPath: string, options: Partial<SlackApiEvent> = {}): SlackApiEvent {
  return {
    rawPath,
    requestContext: { http: { method } },
    headers: {},
    ...options,
  };
}

function setup(fetch?: SlackApiFetchLike) {
  const store = new MemorySlackSubscriptionStore();
  const handler = createSlackApiHandler({
    clientId: "123.456",
    redirectUri: "https://barometer.vinny.dev/api/slack/oauth/callback",
    publicBaseUrl: "https://barometer.vinny.dev",
    providerOptions: PROVIDERS,
    store,
    cipher: new TestCipher(),
    secrets: { get: async () => ({ clientSecret: "client-secret", signingSecret: "signing-secret" }) },
    fetch: fetch ?? vi.fn(async () => response()),
    now: () => NOW,
  });
  return { handler, store };
}

async function beginInstall(
  handler: ReturnType<typeof createSlackApiHandler>,
  body = "scope=custom&provider=aws",
): Promise<string> {
  const result = await handler(
    event("POST", "/api/slack/install", {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    }),
  );
  expect(result.statusCode).toBe(303);
  return new URL(result.headers?.location ?? "").searchParams.get("state") ?? "";
}

describe("Slack API config and installation", () => {
  it("returns the public provider configuration", async () => {
    const { handler } = setup();

    const result = await handler(event("GET", "/api/slack/config"));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body ?? "")).toEqual({
      enabled: true,
      installPath: "/api/slack/install",
      providers: PROVIDERS,
    });
    expect(result.headers?.["cache-control"]).toBe("no-store");
  });

  it("stores only a hashed OAuth state and redirects to Slack", async () => {
    const { handler, store } = setup();
    const putState = vi.spyOn(store, "putOAuthState");

    const rawState = await beginInstall(handler);

    expect(rawState).not.toBe("");
    expect(putState).toHaveBeenCalledWith(
      expect.objectContaining({
        stateHash: hashOAuthState(rawState),
        providers: ["aws"],
        expiresAt: 1_786_104_600,
      }),
    );
    expect(JSON.stringify(putState.mock.calls)).not.toContain(rawState);
  });

  it("rejects invalid provider input before creating state", async () => {
    const { handler, store } = setup();
    const putState = vi.spyOn(store, "putOAuthState");

    const result = await handler(
      event("POST", "/api/slack/install", {
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "scope=custom&provider=not-configured",
      }),
    );

    expect(result.statusCode).toBe(400);
    expect(result.body).toBe("Invalid subscription selection.");
    expect(putState).not.toHaveBeenCalled();
  });
});

describe("Slack OAuth callback", () => {
  it("exchanges a single-use state, encrypts the webhook, stores the subscription, and confirms", async () => {
    const fetch = vi.fn<SlackApiFetchLike>(async (url) => {
      if (url === "https://slack.com/api/oauth.v2.access") {
        return response({
          json: {
            ok: true,
            access_token: "discarded-bot-token",
            team: { id: "T123", name: "Example" },
            incoming_webhook: {
              channel: "internet-health",
              channel_id: "C456",
              url: "https://hooks.slack.com/services/T123/B456/secret",
            },
          },
        });
      }
      return response({ text: "ok" });
    });
    const { handler, store } = setup(fetch);
    const rawState = await beginInstall(handler);

    const result = await handler(
      event("GET", "/api/slack/oauth/callback", {
        queryStringParameters: { code: "one-time-code", state: rawState },
      }),
    );

    expect(result).toEqual({ statusCode: 303, headers: { location: "/subscribe.html?slack=success" } });
    expect(await store.listActiveSubscriptions()).toEqual([
      expect.objectContaining({
        teamId: "T123",
        channelId: "C456",
        providers: ["aws"],
        status: "active",
        installedAt: NOW.toISOString(),
      }),
    ]);
    expect((await store.listActiveSubscriptions())[0]?.webhookCiphertext).not.toContain("hooks.slack.com");

    const oauthCall = fetch.mock.calls.find(([url]) => url === "https://slack.com/api/oauth.v2.access");
    expect(oauthCall).toBeDefined();
    const oauthForm = new URLSearchParams(oauthCall?.[1]?.body);
    expect(Object.fromEntries(oauthForm)).toEqual({
      client_id: "123.456",
      client_secret: "client-secret",
      code: "one-time-code",
      redirect_uri: "https://barometer.vinny.dev/api/slack/oauth/callback",
    });
    expect(fetch.mock.calls.some(([url]) => url === "https://hooks.slack.com/services/T123/B456/secret")).toBe(true);
  });

  it("fails a replay before contacting Slack", async () => {
    const fetch = vi.fn<SlackApiFetchLike>(async () => response());
    const { handler } = setup(fetch);
    const rawState = await beginInstall(handler);
    const callback = event("GET", "/api/slack/oauth/callback", {
      queryStringParameters: { code: "code", state: rawState },
    });
    await handler(callback);
    fetch.mockClear();

    const replay = await handler(callback);

    expect(replay.headers?.location).toBe("/subscribe.html?slack=error&code=state_invalid");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("consumes state and maps an authorization denial to fixed local copy", async () => {
    const fetch = vi.fn<SlackApiFetchLike>(async () => response());
    const { handler } = setup(fetch);
    const rawState = await beginInstall(handler, "scope=all");

    const denied = await handler(
      event("GET", "/api/slack/oauth/callback", {
        queryStringParameters: { error: "access_denied", state: rawState },
      }),
    );

    expect(denied.headers?.location).toBe("/subscribe.html?slack=error&code=access_denied");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("maps Slack exchange failures to a fixed code without exposing Slack data", async () => {
    const fetch = vi.fn<SlackApiFetchLike>(async () =>
      response({ json: { ok: false, error: "invalid_code", sensitive_detail: "do-not-return" } }),
    );
    const { handler } = setup(fetch);
    const rawState = await beginInstall(handler);

    const result = await handler(
      event("GET", "/api/slack/oauth/callback", {
        queryStringParameters: { code: "bad-code", state: rawState },
      }),
    );

    expect(result.headers?.location).toBe("/subscribe.html?slack=error&code=oauth_failed");
    expect(JSON.stringify(result)).not.toContain("invalid_code");
    expect(JSON.stringify(result)).not.toContain("do-not-return");
  });
});

describe("Slack Events API", () => {
  function signedEvent(body: string, timestamp = "1786104000"): Partial<SlackApiEvent> {
    const signature = `v0=${createHmac("sha256", "signing-secret")
      .update(`v0:${timestamp}:${body}`)
      .digest("hex")}`;
    return {
      body,
      headers: {
        "x-slack-request-timestamp": timestamp,
        "x-slack-signature": signature,
      },
    };
  }

  it("answers Slack URL verification only after checking the signature", async () => {
    const { handler } = setup();
    const body = JSON.stringify({ type: "url_verification", challenge: "challenge-value" });

    const result = await handler(event("POST", "/api/slack/events", signedEvent(body)));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body ?? "")).toEqual({ challenge: "challenge-value" });
  });

  it("rejects a missing or invalid Slack signature", async () => {
    const { handler } = setup();

    const result = await handler(
      event("POST", "/api/slack/events", {
        body: JSON.stringify({ type: "url_verification", challenge: "challenge-value" }),
      }),
    );

    expect(result.statusCode).toBe(401);
  });

  it("deactivates every active channel for an uninstalled workspace idempotently", async () => {
    const { handler, store } = setup();
    const installedAt = NOW.toISOString();
    await store.putSubscription({
      teamId: "T123",
      teamName: "Example",
      channelId: "C1",
      channelName: "one",
      webhookCiphertext: "encrypted-webhook-one",
      status: "active",
      installedAt,
      updatedAt: installedAt,
    });
    await store.putSubscription({
      teamId: "T123",
      teamName: "Example",
      channelId: "C2",
      channelName: "two",
      webhookCiphertext: "encrypted-webhook-two",
      status: "active",
      installedAt,
      updatedAt: installedAt,
    });
    const body = JSON.stringify({ type: "event_callback", team_id: "T123", event: { type: "app_uninstalled" } });

    const first = await handler(event("POST", "/api/slack/events", signedEvent(body)));
    const duplicate = await handler(event("POST", "/api/slack/events", signedEvent(body)));

    expect(first.statusCode).toBe(200);
    expect(duplicate.statusCode).toBe(200);
    expect(await store.listActiveSubscriptions()).toEqual([]);
  });
});
