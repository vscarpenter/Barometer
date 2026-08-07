import type { SlackSubscription } from "@barometer/types";
import { bodyFor, type Notifier } from "./alerting/notifier.js";
import type { Notification } from "./alerting/machine.js";
import type { SlackWebhookCipher } from "./slackSecrets.js";
import type { SlackSubscriptionStore } from "./slackSubscriptionStore.js";

const REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_CONCURRENCY = 10;
const TRANSIENT_RETRY_DELAY_MS = 250;
const MAX_RATE_LIMIT_DELAY_MS = 5_000;

export interface SlackSubscriberFetchResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  headers: { get(name: string): string | null };
}

export type SlackSubscriberFetchLike = (
  url: string,
  init: {
    method: "POST";
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
  },
) => Promise<SlackSubscriberFetchResponse>;

export interface SlackSubscribersNotifierOptions {
  store: SlackSubscriptionStore;
  cipher: SlackWebhookCipher;
  fetch?: SlackSubscriberFetchLike;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
  concurrency?: number;
}

export class SlackSubscribersNotifier implements Notifier {
  private readonly fetch: SlackSubscriberFetchLike;
  private readonly now: () => Date;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly concurrency: number;

  // One subscription query per notifier instance: a run with N transitions should
  // not issue N identical DynamoDB queries. The cache therefore lives exactly as
  // long as the instance, and handler.ts builds a fresh notifier per run for that
  // reason — hoisting this instance into a module-level cache would serve a warm
  // container stale subscribers for hours. The AWS clients are what get reused.
  private activeSubscriptions?: Promise<SlackSubscription[]>;

  constructor(private readonly options: SlackSubscribersNotifierOptions) {
    this.fetch = options.fetch ?? defaultFetch;
    this.now = options.now ?? (() => new Date());
    this.sleep = options.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
    this.concurrency = Math.max(1, Math.floor(options.concurrency ?? DEFAULT_CONCURRENCY));
  }

  async send(notification: Notification): Promise<void> {
    this.activeSubscriptions ??= this.options.store.listActiveSubscriptions();
    const active = await this.activeSubscriptions;
    const recipients = active.filter((subscription) => subscriberWants(subscription, notification));

    await mapWithConcurrency(recipients, this.concurrency, async (subscription) => {
      try {
        await this.deliver(subscription, notification);
      } catch (error) {
        logDeliveryFailure("slack_subscriber_send_failed", subscription, error);
      }
    });
  }

  /**
   * Mark a revoked webhook inactive and drop it from the per-run cache, so the rest
   * of this run's notifications skip it instead of re-POSTing to a dead endpoint.
   * Deliveries run concurrently, so the cache is updated by chaining onto the
   * existing promise — never read-then-write across an await, which would drop a
   * sibling's deactivation.
   */
  private async deactivate(subscription: SlackSubscription): Promise<void> {
    await this.options.store.deactivateSubscription(
      subscription.teamId,
      subscription.channelId,
      "webhook_revoked",
      this.now().toISOString(),
    );
    this.activeSubscriptions = (this.activeSubscriptions ?? Promise.resolve([])).then((active) =>
      active.filter(
        (candidate) =>
          candidate.teamId !== subscription.teamId || candidate.channelId !== subscription.channelId,
      ),
    );
  }

  private async deliver(subscription: SlackSubscription, notification: Notification): Promise<void> {
    const webhookUrl = await this.options.cipher.decrypt(
      subscription.webhookCiphertext,
      subscription.teamId,
      subscription.channelId,
    );
    const request = () =>
      this.fetch(webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: bodyFor(notification) }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

    let response: SlackSubscriberFetchResponse;
    try {
      response = await request();
    } catch {
      await this.sleep(TRANSIENT_RETRY_DELAY_MS);
      response = await request();
    }

    if (response.ok) return;
    if (isTerminalStatus(response.status)) {
      await this.deactivate(subscription);
      console.log(
        JSON.stringify({
          ts: this.now().toISOString(),
          event: "slack_subscription_deactivated",
          teamId: subscription.teamId,
          channelId: subscription.channelId,
          reason: "webhook_revoked",
          status: response.status,
        }),
      );
      return;
    }

    if (response.status === 429 || response.status >= 500) {
      await this.sleep(retryDelay(response));
      response = await request();
      if (response.ok) return;
      if (isTerminalStatus(response.status)) {
        await this.options.store.deactivateSubscription(
          subscription.teamId,
          subscription.channelId,
          "webhook_revoked",
          this.now().toISOString(),
        );
        return;
      }
    }

    throw new SlackDeliveryError(response.status);
  }
}

function subscriberWants(subscription: SlackSubscription, notification: Notification): boolean {
  if (!subscription.providers || subscription.providers.length === 0) return true;
  if (notification.kind === "storm-front" || notification.kind === "storm-clear") return true;
  return subscription.providers.includes(notification.providerId);
}

function isTerminalStatus(status: number): boolean {
  return status === 403 || status === 404 || status === 410;
}

function retryDelay(response: SlackSubscriberFetchResponse): number {
  if (response.status !== 429) return TRANSIENT_RETRY_DELAY_MS;
  const seconds = Number(response.headers.get("retry-after"));
  if (!Number.isFinite(seconds) || seconds <= 0) return TRANSIENT_RETRY_DELAY_MS;
  return Math.min(seconds * 1_000, MAX_RATE_LIMIT_DELAY_MS);
}

async function mapWithConcurrency<T>(
  values: T[],
  concurrency: number,
  operation: (value: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (next < values.length) {
      const index = next;
      next += 1;
      await operation(values[index]!);
    }
  });
  await Promise.all(workers);
}

class SlackDeliveryError extends Error {
  constructor(readonly status: number) {
    super(`Slack subscriber delivery failed with status ${status}`);
    this.name = "SlackDeliveryError";
  }
}

function logDeliveryFailure(event: string, subscription: SlackSubscription, error: unknown): void {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      event,
      teamId: subscription.teamId,
      channelId: subscription.channelId,
      errorType: error instanceof Error ? error.name : "UnknownError",
      ...(error instanceof SlackDeliveryError ? { status: error.status } : {}),
    }),
  );
}

const defaultFetch: SlackSubscriberFetchLike = async (url, init) => {
  return fetch(url, init) as Promise<SlackSubscriberFetchResponse>;
};
