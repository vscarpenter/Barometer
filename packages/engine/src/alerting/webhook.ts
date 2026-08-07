import { createHmac } from "node:crypto";
import type { Notification } from "./machine.js";
import { bodyFor } from "./notifier.js";
import type { Notifier } from "./notifier.js";

/**
 * Webhook delivery channels behind the same Notifier seam as SNS/Telegram.
 * Three flavors: a generic JSON webhook (optionally HMAC-signed so receivers
 * can authenticate the sender), and the Slack / Discord incoming-webhook
 * formats. All throw on failure — CompositeNotifier already implements the
 * "throw only when nothing was delivered" policy, so a broken webhook can
 * never replay alerts on a healthy channel.
 */

// Same client-side bound as the Telegram calls: a hung webhook receiver must
// not burn the Lambda's 60s budget.
const WEBHOOK_TIMEOUT_MS = 10_000;

export type WebhookFetchLike = (
  url: string,
  init: {
    method: "POST";
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number }>;

async function postJson(
  url: string,
  body: string,
  headers: Record<string, string>,
  fetchImpl: WebhookFetchLike | undefined,
  channel: string,
): Promise<void> {
  const impl = fetchImpl ?? (globalThis.fetch as WebhookFetchLike);
  const response = await impl(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
    signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${channel} delivery failed (HTTP ${response.status})`);
}

export interface WebhookNotifierOptions {
  url: string;
  /** When set, requests carry X-Barometer-Signature: sha256=<hmac-hex of the body>. */
  secret?: string;
  fetch?: WebhookFetchLike;
  now?: () => string;
}

/** Generic JSON webhook: the full notification, machine-readable. */
export class WebhookNotifier implements Notifier {
  constructor(private readonly options: WebhookNotifierOptions) {}

  async send(notification: Notification): Promise<void> {
    const body = JSON.stringify({
      event: notification.kind,
      providerId: notification.providerId,
      displayName: notification.displayName,
      status: notification.status,
      ...(notification.incidentTitle ? { incidentTitle: notification.incidentTitle } : {}),
      ...(notification.incidentUrl ? { incidentUrl: notification.incidentUrl } : {}),
      ...(notification.providers ? { providers: notification.providers } : {}),
      sentAt: (this.options.now ?? (() => new Date().toISOString()))(),
    });
    const headers: Record<string, string> = {};
    if (this.options.secret) {
      headers["x-barometer-signature"] = `sha256=${createHmac("sha256", this.options.secret).update(body).digest("hex")}`;
    }
    await postJson(this.options.url, body, headers, this.options.fetch, "Webhook");
  }
}

export interface IncomingWebhookOptions {
  url: string;
  fetch?: WebhookFetchLike;
}

/** Slack incoming webhook: { text } with the same body the email carries. */
export class SlackWebhookNotifier implements Notifier {
  constructor(private readonly options: IncomingWebhookOptions) {}

  async send(notification: Notification): Promise<void> {
    const body = JSON.stringify({ text: bodyFor(notification) });
    await postJson(this.options.url, body, {}, this.options.fetch, "Slack webhook");
  }
}

/** Discord webhook: { content }, clamped to Discord's 2000-char limit. */
export class DiscordWebhookNotifier implements Notifier {
  constructor(private readonly options: IncomingWebhookOptions) {}

  async send(notification: Notification): Promise<void> {
    const body = JSON.stringify({ content: bodyFor(notification).slice(0, 2000) });
    await postJson(this.options.url, body, {}, this.options.fetch, "Discord webhook");
  }
}
