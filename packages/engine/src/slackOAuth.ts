import { createHash, createHmac, randomBytes as nodeRandomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { SlackOAuthStateSchema, type SlackOAuthState, type SlackProviderOption } from "@barometer/types";

const OAUTH_STATE_TTL_SECONDS = 10 * 60;
const SLACK_REQUEST_MAX_AGE_SECONDS = 5 * 60;

export interface ProviderSelection {
  providers: string[] | undefined;
}

export function parseInstallForm(body: string, providerOptions: SlackProviderOption[]): ProviderSelection {
  const form = new URLSearchParams(body);
  const scope = form.get("scope");
  if (scope === "all") return { providers: undefined };
  if (scope !== "custom") throw new Error("Invalid subscription scope");

  const requested = new Set(form.getAll("provider"));
  if (requested.size === 0) throw new Error("Select at least one provider");

  const available = new Set(providerOptions.map((provider) => provider.id));
  for (const providerId of requested) {
    if (!available.has(providerId)) throw new Error(`Unknown provider: ${providerId}`);
  }

  return {
    providers: providerOptions.map((provider) => provider.id).filter((providerId) => requested.has(providerId)),
  };
}

export interface CreateOAuthStateOptions extends ProviderSelection {
  now?: Date;
  randomBytes?: () => Uint8Array;
}

export function createOAuthState(options: CreateOAuthStateOptions): {
  rawState: string;
  record: SlackOAuthState;
} {
  const now = options.now ?? new Date();
  const bytes = (options.randomBytes ?? (() => nodeRandomBytes(32)))();
  const rawState = Buffer.from(bytes).toString("base64url");
  const record = SlackOAuthStateSchema.parse({
    stateHash: hashOAuthState(rawState),
    ...(options.providers ? { providers: options.providers } : {}),
    createdAt: now.toISOString(),
    expiresAt: Math.floor(now.getTime() / 1000) + OAUTH_STATE_TTL_SECONDS,
  });
  return { rawState, record };
}

export function hashOAuthState(rawState: string): string {
  return createHash("sha256").update(rawState).digest("hex");
}

export function buildSlackAuthorizeUrl(options: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL("https://slack.com/oauth/v2/authorize");
  url.searchParams.set("client_id", options.clientId);
  url.searchParams.set("redirect_uri", options.redirectUri);
  url.searchParams.set("scope", "incoming-webhook");
  url.searchParams.set("state", options.state);
  return url.toString();
}

const SlackOAuthSuccessSchema = z.object({
  ok: z.literal(true),
  team: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
  }),
  incoming_webhook: z.object({
    channel: z.string().min(1),
    channel_id: z.string().min(1),
    url: z.string().url(),
  }),
});

const SlackOAuthFailureSchema = z.object({
  ok: z.literal(false),
  error: z.string().default("unknown_error"),
});

export interface SlackOAuthInstallation {
  teamId: string;
  teamName: string;
  channelId: string;
  channelName: string;
  webhookUrl: string;
}

export function parseSlackOAuthAccessResponse(input: unknown): SlackOAuthInstallation {
  const failure = SlackOAuthFailureSchema.safeParse(input);
  if (failure.success) throw new Error(`Slack OAuth exchange failed: ${failure.data.error}`);

  const parsed = SlackOAuthSuccessSchema.parse(input);
  const webhook = new URL(parsed.incoming_webhook.url);
  if (!isSlackIncomingWebhookUrl(webhook.toString())) {
    throw new Error("Slack OAuth response did not include a valid Slack incoming webhook");
  }

  return {
    teamId: parsed.team.id,
    teamName: parsed.team.name,
    channelId: parsed.incoming_webhook.channel_id,
    channelName: parsed.incoming_webhook.channel,
    webhookUrl: webhook.toString(),
  };
}

export function isSlackIncomingWebhookUrl(value: string): boolean {
  try {
    const webhook = new URL(value);
    return webhook.protocol === "https:" && webhook.hostname === "hooks.slack.com" && webhook.pathname.startsWith("/services/");
  } catch {
    return false;
  }
}

export function verifySlackSignature(options: {
  body: string;
  timestamp: string | undefined;
  signature: string | undefined;
  signingSecret: string;
  nowEpochSeconds?: number;
}): boolean {
  if (!options.timestamp || !options.signature || !/^v0=[a-f0-9]{64}$/.test(options.signature)) return false;
  const timestamp = Number(options.timestamp);
  if (!Number.isInteger(timestamp)) return false;
  const now = options.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > SLACK_REQUEST_MAX_AGE_SECONDS) return false;

  const expected = `v0=${createHmac("sha256", options.signingSecret)
    .update(`v0:${options.timestamp}:${options.body}`)
    .digest("hex")}`;
  const expectedBytes = Buffer.from(expected);
  const actualBytes = Buffer.from(options.signature);
  return expectedBytes.length === actualBytes.length && timingSafeEqual(expectedBytes, actualBytes);
}
