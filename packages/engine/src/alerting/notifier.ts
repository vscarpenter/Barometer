import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";
import type { Notification } from "./machine.js";

/** Delivery boundary. Implementations keep alert state separate from transport. */
export interface Notifier {
  send(notification: Notification): Promise<void>;
}

type FetchLike = (
  url: string,
  init: {
    method: "POST";
    headers: Record<string, string>;
    body: string;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

function subjectFor(n: Notification): string {
  const text =
    n.kind === "outage"
      ? `[Barometer] ${n.displayName}: ${n.status}`
      : `[Barometer] ${n.displayName} recovered`;
  return text.slice(0, 100); // SNS subject limit
}

function bodyFor(n: Notification): string {
  const lines =
    n.kind === "outage"
      ? [`${n.displayName} is reporting ${n.status}.`]
      : [`${n.displayName} has returned to operational.`];
  if (n.incidentTitle) lines.push(`Incident: ${n.incidentTitle}`);
  if (n.incidentUrl) lines.push(n.incidentUrl);
  return lines.join("\n");
}

function truthy(value: string | undefined): boolean {
  return value === "1" || value?.toLowerCase() === "true" || value?.toLowerCase() === "yes";
}

function requireEnv(env: Record<string, string | undefined>, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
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
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) throw new AggregateError(failures, "Multiple notifiers failed");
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
  fetch?: FetchLike;
}

export class TelegramNotifier implements Notifier {
  private readonly fetch: FetchLike;

  constructor(private readonly options: TelegramNotifierOptions) {
    this.fetch = options.fetch ?? globalThis.fetch;
  }

  async send(notification: Notification): Promise<void> {
    const response = await this.fetch(`https://api.telegram.org/bot${this.options.botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: this.options.chatId,
        text: bodyFor(notification),
        disable_notification: this.options.disableNotification ?? false,
      }),
    });

    if (!response.ok) {
      const description = await telegramErrorDescription(response);
      throw new Error(`Telegram sendMessage failed (${response.status})${description ? `: ${description}` : ""}`);
    }
  }
}

async function telegramErrorDescription(response: Pick<Awaited<ReturnType<FetchLike>>, "json" | "text">): Promise<string> {
  try {
    const body = await response.json();
    if (body && typeof body === "object" && "description" in body && typeof body.description === "string") {
      return body.description;
    }
  } catch {
    // Fall back to raw text below.
  }
  try {
    return await response.text();
  } catch {
    return "";
  }
}

export function buildNotifierFromEnv(env: Record<string, string | undefined> = process.env): Notifier {
  const notifiers: Notifier[] = [new SnsNotifier(requireEnv(env, "SNS_TOPIC_ARN"))];
  const telegramEnabled = truthy(env.TELEGRAM_ENABLED) || Boolean(env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_CHAT_ID);

  if (telegramEnabled) {
    notifiers.push(
      new TelegramNotifier({
        botToken: requireEnv(env, "TELEGRAM_BOT_TOKEN"),
        chatId: requireEnv(env, "TELEGRAM_CHAT_ID"),
        disableNotification: truthy(env.TELEGRAM_DISABLE_NOTIFICATION),
      }),
    );
  }

  return notifiers.length === 1 ? notifiers[0]! : new CompositeNotifier(notifiers);
}
