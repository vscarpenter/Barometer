import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";
import type { Store } from "../store/types.js";
import { readTelegramSubscribersFile } from "../telegramSubscriptions.js";
import { requireEnv, sendTelegramMessage, truthy, type TelegramFetchLike } from "../telegram.js";
import { WebhookNotifier, SlackWebhookNotifier, DiscordWebhookNotifier, type WebhookFetchLike } from "./webhook.js";
import type { Notification } from "./machine.js";

/** Delivery boundary. Implementations keep alert state separate from transport. */
export interface Notifier {
  send(notification: Notification): Promise<void>;
}

function subjectFor(n: Notification): string {
  const text =
    n.kind === "storm-front"
      ? `[Barometer] Storm front: ${n.providers?.length ?? 0} providers down at once`
      : n.kind === "storm-clear"
        ? "[Barometer] Storm front cleared"
        : n.kind === "outage"
          ? `[Barometer] ${n.displayName}: ${n.status}`
          : `[Barometer] ${n.displayName} recovered`;
  return text.slice(0, 100); // SNS subject limit
}

export function bodyFor(n: Notification): string {
  if (n.kind === "storm-front") {
    const lines = [
      `Storm front: ${n.providers?.length ?? 0} providers are down at once — likely a shared-infrastructure event, not coincidence.`,
    ];
    if (n.providers?.length) lines.push(`Down: ${n.providers.join(", ")}`);
    return lines.join("\n");
  }
  if (n.kind === "storm-clear") {
    return "The storm front has cleared. Providers may still be recovering individually.";
  }
  const lines =
    n.kind === "outage"
      ? [`${n.displayName} is reporting ${n.status}.`]
      : [`${n.displayName} has returned to operational.`];
  if (n.incidentTitle) lines.push(`Incident: ${n.incidentTitle}`);
  if (n.incidentUrl) lines.push(n.incidentUrl);
  return lines.join("\n");
}

/** Collects notifications (for dry-run / tests) and logs each as structured JSON. */
export class ConsoleNotifier implements Notifier {
  readonly sent: Notification[] = [];

  async send(notification: Notification): Promise<void> {
    this.sent.push(notification);
    console.log(JSON.stringify({ event: "alert", ...notification }));
  }
}

export class CompositeNotifier implements Notifier {
  constructor(private readonly notifiers: Notifier[]) {}

  async send(notification: Notification): Promise<void> {
    const failures: unknown[] = [];
    for (const notifier of this.notifiers) {
      try {
        await notifier.send(notification);
      } catch (err) {
        failures.push(err);
      }
    }
    // Throw only when NOTHING was delivered: the run aborts before persisting
    // alert state, so the transition retries next cycle. A partial failure must
    // not throw — rethrowing after a successful channel would replay the same
    // alert there every 5 minutes until the broken channel recovers.
    if (failures.length === this.notifiers.length && failures.length > 0) {
      if (failures.length === 1) throw failures[0];
      throw new AggregateError(failures, "All notifiers failed");
    }
    for (const err of failures) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          event: "notifier_partial_failure",
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }
}

export class SnsNotifier implements Notifier {
  constructor(
    private readonly topicArn: string,
    private readonly client: SNSClient = new SNSClient({}),
  ) {}

  async send(notification: Notification): Promise<void> {
    await this.client.send(
      new PublishCommand({
        TopicArn: this.topicArn,
        Subject: subjectFor(notification),
        Message: bodyFor(notification),
      }),
    );
  }
}

export interface TelegramNotifierOptions {
  botToken: string;
  chatId: string;
  disableNotification?: boolean;
  fetch?: TelegramFetchLike;
}

export class TelegramNotifier implements Notifier {
  constructor(private readonly options: TelegramNotifierOptions) {}

  async send(notification: Notification): Promise<void> {
    await sendTelegramMessage({
      botToken: this.options.botToken,
      chatId: this.options.chatId,
      text: bodyFor(notification),
      disableNotification: this.options.disableNotification,
      fetch: this.options.fetch,
    });
  }
}

export interface TelegramSubscribersNotifierOptions {
  botToken: string;
  store: Store;
  disableNotification?: boolean;
  fetch?: TelegramFetchLike;
}

export class TelegramSubscribersNotifier implements Notifier {
  // One registry read per notifier instance (= per Lambda invocation): the
  // sync step already read/wrote this key moments earlier, and a run with N
  // transitions should not issue N identical S3 GETs.
  private registryPromise?: ReturnType<typeof readTelegramSubscribersFile>;

  constructor(private readonly options: TelegramSubscribersNotifierOptions) {}

  async send(notification: Notification): Promise<void> {
    this.registryPromise ??= readTelegramSubscribersFile(this.options.store, new Date().toISOString());
    const registry = await this.registryPromise;
    const subscribers = registry.subscribers.filter(
      (subscriber) => subscriber.status === "active" && subscriberWants(subscriber, notification),
    );
    for (const subscriber of subscribers) {
      try {
        await sendTelegramMessage({
          botToken: this.options.botToken,
          chatId: subscriber.chatId,
          text: bodyFor(notification),
          disableNotification: this.options.disableNotification,
          fetch: this.options.fetch,
        });
      } catch (err) {
        console.log(
          JSON.stringify({
            event: "telegram_subscriber_send_failed",
            chatId: subscriber.chatId,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    }
  }
}

/**
 * A subscriber's `/subscribe <providers>` filter scopes provider alerts;
 * storm-front notices are about the internet, not one provider, so every
 * subscriber gets them regardless of filter.
 */
function subscriberWants(
  subscriber: { providers?: string[] },
  notification: Notification,
): boolean {
  if (!subscriber.providers || subscriber.providers.length === 0) return true;
  if (notification.kind === "storm-front" || notification.kind === "storm-clear") return true;
  return subscriber.providers.includes(notification.providerId);
}

export interface BuildNotifierOptions {
  store?: Store;
  fetch?: TelegramFetchLike;
  webhookFetch?: WebhookFetchLike;
  slackSubscribers?: Notifier;
}

export function buildNotifierFromEnv(
  env: Record<string, string | undefined> = process.env,
  options: BuildNotifierOptions = {},
): Notifier {
  const notifiers: Notifier[] = [new SnsNotifier(requireEnv(env, "SNS_TOPIC_ARN"))];
  const telegramEnabled = truthy(env.TELEGRAM_ENABLED) || Boolean(env.TELEGRAM_CHAT_ID);

  // Webhook channels are opt-in per URL; each is independent and CompositeNotifier
  // keeps one broken channel from replaying alerts on the healthy ones.
  if (env.ALERT_WEBHOOK_URL) {
    notifiers.push(
      new WebhookNotifier({
        url: env.ALERT_WEBHOOK_URL,
        ...(env.ALERT_WEBHOOK_SECRET ? { secret: env.ALERT_WEBHOOK_SECRET } : {}),
        ...(options.webhookFetch ? { fetch: options.webhookFetch } : {}),
      }),
    );
  }
  if (env.SLACK_WEBHOOK_URL) {
    notifiers.push(
      new SlackWebhookNotifier({
        url: env.SLACK_WEBHOOK_URL,
        ...(options.webhookFetch ? { fetch: options.webhookFetch } : {}),
      }),
    );
  }
  if (env.DISCORD_WEBHOOK_URL) {
    notifiers.push(
      new DiscordWebhookNotifier({
        url: env.DISCORD_WEBHOOK_URL,
        ...(options.webhookFetch ? { fetch: options.webhookFetch } : {}),
      }),
    );
  }

  if (telegramEnabled) {
    notifiers.push(
      new TelegramNotifier({
        botToken: requireEnv(env, "TELEGRAM_BOT_TOKEN"),
        chatId: requireEnv(env, "TELEGRAM_CHAT_ID"),
        disableNotification: truthy(env.TELEGRAM_DISABLE_NOTIFICATION),
        fetch: options.fetch,
      }),
    );
  }

  if (truthy(env.TELEGRAM_SUBSCRIPTIONS_ENABLED)) {
    if (!options.store) throw new Error("Store is required when TELEGRAM_SUBSCRIPTIONS_ENABLED is true.");
    notifiers.push(
      new TelegramSubscribersNotifier({
        botToken: requireEnv(env, "TELEGRAM_BOT_TOKEN"),
        store: options.store,
        disableNotification: truthy(env.TELEGRAM_DISABLE_NOTIFICATION),
        fetch: options.fetch,
      }),
    );
  }

  if (truthy(env.SLACK_SUBSCRIPTIONS_ENABLED)) {
    if (!options.slackSubscribers) {
      throw new Error("Slack subscriber notifier is required when SLACK_SUBSCRIPTIONS_ENABLED is true.");
    }
    notifiers.push(options.slackSubscribers);
  }

  return notifiers.length === 1 ? notifiers[0]! : new CompositeNotifier(notifiers);
}
