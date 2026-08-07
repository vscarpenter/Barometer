import { z } from "zod";
import type { SlackProviderOption, SlackSubscription } from "@barometer/types";
import {
  buildSlackAuthorizeUrl,
  createOAuthState,
  hashOAuthState,
  parseInstallForm,
  parseSlackOAuthAccessResponse,
  verifySlackSignature,
} from "./slackOAuth.js";
import type { SlackAppSecretProvider, SlackWebhookCipher } from "./slackSecrets.js";
import type { SlackSubscriptionStore } from "./slackSubscriptionStore.js";

const REQUEST_TIMEOUT_MS = 10_000;

export interface SlackApiEvent {
  rawPath?: string;
  requestContext?: { http?: { method?: string } };
  headers?: Record<string, string | undefined> | null;
  queryStringParameters?: Record<string, string | undefined> | null;
  body?: string | null;
  isBase64Encoded?: boolean;
}

export interface SlackApiResponse {
  statusCode: number;
  headers?: Record<string, string>;
  body?: string;
}

export interface SlackApiFetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
  headers: { get(name: string): string | null };
}

export type SlackApiFetchLike = (
  url: string,
  init: {
    method: "POST";
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
  },
) => Promise<SlackApiFetchResponse>;

export interface SlackApiDependencies {
  clientId: string;
  redirectUri: string;
  publicBaseUrl: string;
  providerOptions: SlackProviderOption[];
  store: SlackSubscriptionStore;
  cipher: SlackWebhookCipher;
  secrets: SlackAppSecretProvider;
  fetch?: SlackApiFetchLike;
  now?: () => Date;
}

const SlackEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("url_verification"),
    challenge: z.string().min(1),
  }),
  z.object({
    type: z.literal("event_callback"),
    team_id: z.string().min(1),
    event: z.object({ type: z.string().min(1) }).passthrough(),
  }),
]);

export function createSlackApiHandler(
  dependencies: SlackApiDependencies,
): (event: SlackApiEvent) => Promise<SlackApiResponse> {
  const fetch = dependencies.fetch ?? defaultFetch;
  const now = dependencies.now ?? (() => new Date());
  const publicBaseUrl = new URL(dependencies.publicBaseUrl).origin;

  return async (event) => {
    const method = event.requestContext?.http?.method?.toUpperCase();
    const path = event.rawPath;

    if (method === "GET" && path === "/api/slack/config") {
      return json(200, {
        enabled: true,
        installPath: "/api/slack/install",
        providers: dependencies.providerOptions,
      });
    }

    if (method === "POST" && path === "/api/slack/install") {
      return handleInstall(event, dependencies, now);
    }

    if (method === "GET" && path === "/api/slack/oauth/callback") {
      return handleCallback(event, dependencies, fetch, now, publicBaseUrl);
    }

    if (method === "POST" && path === "/api/slack/events") {
      return handleEvent(event, dependencies, now);
    }

    return text(404, "Not found.");
  };
}

async function handleInstall(
  event: SlackApiEvent,
  dependencies: SlackApiDependencies,
  now: () => Date,
): Promise<SlackApiResponse> {
  if (header(event.headers, "content-type")?.split(";", 1)[0]?.trim() !== "application/x-www-form-urlencoded") {
    return text(415, "Expected a form submission.");
  }

  let providers: string[] | undefined;
  try {
    providers = parseInstallForm(rawBody(event), dependencies.providerOptions).providers;
  } catch {
    return text(400, "Invalid subscription selection.");
  }

  try {
    const state = createOAuthState({ providers, now: now() });
    await dependencies.store.putOAuthState(state.record);
    return redirect(
      buildSlackAuthorizeUrl({
        clientId: dependencies.clientId,
        redirectUri: dependencies.redirectUri,
        state: state.rawState,
      }),
    );
  } catch (error) {
    logFailure("slack_install_failed", error);
    return text(500, "Slack installation is temporarily unavailable.");
  }
}

async function handleCallback(
  event: SlackApiEvent,
  dependencies: SlackApiDependencies,
  fetch: SlackApiFetchLike,
  now: () => Date,
  publicBaseUrl: string,
): Promise<SlackApiResponse> {
  const query = event.queryStringParameters ?? {};
  const rawState = query.state;
  if (!rawState) return redirectError("state_invalid");

  let state;
  try {
    state = await dependencies.store.consumeOAuthState(
      hashOAuthState(rawState),
      Math.floor(now().getTime() / 1000),
    );
  } catch (error) {
    logFailure("slack_state_consume_failed", error);
    return redirectError("service_unavailable");
  }
  if (!state) return redirectError("state_invalid");
  if (query.error) return redirectError("access_denied");
  if (!query.code) return redirectError("oauth_failed");

  let clientSecret: string;
  try {
    clientSecret = (await dependencies.secrets.get()).clientSecret;
  } catch (error) {
    logFailure("slack_secret_load_failed", error);
    return redirectError("service_unavailable");
  }

  let installation;
  try {
    const form = new URLSearchParams({
      client_id: dependencies.clientId,
      client_secret: clientSecret,
      code: query.code,
      redirect_uri: dependencies.redirectUri,
    });
    const response = await fetch("https://slack.com/api/oauth.v2.access", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error("Slack OAuth endpoint returned a non-success response");
    installation = parseSlackOAuthAccessResponse(await response.json());
  } catch (error) {
    logFailure("slack_oauth_exchange_failed", error);
    return redirectError("oauth_failed");
  }

  const installedAt = now().toISOString();
  let subscription: SlackSubscription;
  try {
    const webhookCiphertext = await dependencies.cipher.encrypt(
      installation.webhookUrl,
      installation.teamId,
      installation.channelId,
    );
    subscription = {
      teamId: installation.teamId,
      teamName: installation.teamName,
      channelId: installation.channelId,
      channelName: installation.channelName,
      webhookCiphertext,
      ...(state.providers ? { providers: state.providers } : {}),
      status: "active",
      installedAt,
      updatedAt: installedAt,
    };
    await dependencies.store.putSubscription(subscription);
  } catch (error) {
    logFailure("slack_subscription_store_failed", error);
    return redirectError("service_unavailable");
  }

  await sendConfirmation(fetch, installation.webhookUrl, publicBaseUrl, subscription);
  return redirect("/subscribe.html?slack=success");
}

async function sendConfirmation(
  fetch: SlackApiFetchLike,
  webhookUrl: string,
  publicBaseUrl: string,
  subscription: SlackSubscription,
): Promise<void> {
  try {
    const selection = subscription.providers?.length
      ? `${subscription.providers.length} selected providers`
      : "all providers";
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text: `Barometer alerts are connected for ${selection}. Manage subscriptions at ${publicBaseUrl}/subscribe.html`,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Slack confirmation returned status ${response.status}`);
  } catch (error) {
    logFailure("slack_install_confirmation_failed", error, {
      teamId: subscription.teamId,
      channelId: subscription.channelId,
    });
  }
}

async function handleEvent(
  event: SlackApiEvent,
  dependencies: SlackApiDependencies,
  now: () => Date,
): Promise<SlackApiResponse> {
  const body = rawBody(event);
  let signingSecret: string;
  try {
    signingSecret = (await dependencies.secrets.get()).signingSecret;
  } catch (error) {
    logFailure("slack_secret_load_failed", error);
    return text(500, "Temporarily unavailable.");
  }

  const valid = verifySlackSignature({
    body,
    timestamp: header(event.headers, "x-slack-request-timestamp"),
    signature: header(event.headers, "x-slack-signature"),
    signingSecret,
    nowEpochSeconds: Math.floor(now().getTime() / 1000),
  });
  if (!valid) return text(401, "Invalid signature.");

  let payload: z.infer<typeof SlackEventSchema>;
  try {
    payload = SlackEventSchema.parse(JSON.parse(body));
  } catch {
    return text(400, "Invalid event.");
  }

  if (payload.type === "url_verification") return json(200, { challenge: payload.challenge });

  if (payload.event.type === "app_uninstalled") {
    try {
      const count = await dependencies.store.deactivateTeam(
        payload.team_id,
        "app_uninstalled",
        now().toISOString(),
      );
      console.log(
        JSON.stringify({
          ts: now().toISOString(),
          event: "slack_app_uninstalled",
          teamId: payload.team_id,
          subscriptionsDeactivated: count,
        }),
      );
    } catch (error) {
      logFailure("slack_uninstall_failed", error, { teamId: payload.team_id });
      return text(500, "Temporarily unavailable.");
    }
  }

  return text(200, "ok");
}

function rawBody(event: SlackApiEvent): string {
  const body = event.body ?? "";
  return event.isBase64Encoded ? Buffer.from(body, "base64").toString("utf8") : body;
}

function header(
  headers: SlackApiEvent["headers"],
  wanted: string,
): string | undefined {
  if (!headers) return undefined;
  const entry = Object.entries(headers).find(([name]) => name.toLowerCase() === wanted);
  return entry?.[1];
}

function json(statusCode: number, value: unknown): SlackApiResponse {
  return {
    statusCode,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
    body: JSON.stringify(value),
  };
}

function text(statusCode: number, body: string): SlackApiResponse {
  return {
    statusCode,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
    body,
  };
}

function redirect(location: string): SlackApiResponse {
  return { statusCode: 303, headers: { location } };
}

function redirectError(code: "state_invalid" | "access_denied" | "oauth_failed" | "service_unavailable") {
  return redirect(`/subscribe.html?slack=error&code=${code}`);
}

function logFailure(event: string, error: unknown, fields: Record<string, unknown> = {}): void {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      event,
      ...fields,
      errorType: error instanceof Error ? error.name : "UnknownError",
    }),
  );
}

const defaultFetch: SlackApiFetchLike = async (url, init) => {
  return fetch(url, init) as Promise<SlackApiFetchResponse>;
};
