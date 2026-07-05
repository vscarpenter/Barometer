import {
  TelegramChatTypeSchema,
  TelegramSubscribersFileSchema,
  type TelegramChatType,
  type TelegramSubscriber,
  type TelegramSubscribersFile,
  type TelegramSubscribeConfig,
} from "@barometer/types";
import type { Store } from "./store/types.js";
import {
  getTelegramUpdates,
  requireEnv,
  sendTelegramMessage,
  truthy,
  type TelegramFetchLike,
  type TelegramUpdate,
} from "./telegram.js";

const PRIVATE_SUBSCRIBERS_KEY = "private/telegram-subscribers.json";
export const PUBLIC_SUBSCRIBE_CONFIG_KEY = "status/telegram-subscribe.json";
const SHORT_CACHE = "max-age=60";
const PRIVATE_CACHE = "no-store";
type TelegramChat = NonNullable<TelegramUpdate["message"]>["chat"];

export interface TelegramSubscriptionOptions {
  botToken: string;
  botUsername: string;
  disableNotification?: boolean;
  fetch?: TelegramFetchLike;
}

interface Confirmation {
  chatId: string;
  text: string;
}

export function telegramSubscriptionOptionsFromEnv(
  env: Record<string, string | undefined> = process.env,
  fetch?: TelegramFetchLike,
): TelegramSubscriptionOptions | null {
  if (!truthy(env.TELEGRAM_SUBSCRIPTIONS_ENABLED)) return null;
  return {
    botToken: requireEnv(env, "TELEGRAM_BOT_TOKEN"),
    botUsername: normalizeBotUsername(requireEnv(env, "TELEGRAM_BOT_USERNAME")),
    disableNotification: truthy(env.TELEGRAM_DISABLE_NOTIFICATION),
    fetch,
  };
}

export function normalizeBotUsername(input: string): string {
  const value = input
    .trim()
    .replace(/^@/, "")
    .replace(/^https:\/\/t\.me\//i, "")
    .split(/[/?#]/)[0]!;
  if (!/^[A-Za-z0-9_]{5,64}$/.test(value)) throw new Error("TELEGRAM_BOT_USERNAME must be a Telegram username");
  return value;
}

export async function syncTelegramSubscriptions(
  store: Store,
  options: TelegramSubscriptionOptions | null,
  nowIso: string,
): Promise<void> {
  if (!options) {
    await writePublicSubscribeConfig(store, { enabled: false, botUsername: null, subscriberCount: 0, updatedAt: nowIso });
    return;
  }

  let registry = await readTelegramSubscribersFile(store, nowIso);
  try {
    const updates = await getTelegramUpdates({
      botToken: options.botToken,
      offset: registry.nextUpdateId,
      fetch: options.fetch,
    });
    const applied = applyTelegramUpdates(registry, updates, nowIso);
    registry = applied.registry;
    await store.writeJson(PRIVATE_SUBSCRIBERS_KEY, registry, PRIVATE_CACHE);
    await sendConfirmations(options, applied.confirmations);
  } catch (err) {
    log({
      event: "telegram_subscription_sync_failed",
      error: err instanceof Error ? err.message : String(err),
    });
  }

  await writePublicSubscribeConfig(store, {
    enabled: true,
    botUsername: options.botUsername,
    subscriberCount: countActiveSubscribers(registry),
    updatedAt: nowIso,
  });
}

export async function readTelegramSubscribersFile(store: Store, nowIso: string): Promise<TelegramSubscribersFile> {
  return store.readJson(PRIVATE_SUBSCRIBERS_KEY, TelegramSubscribersFileSchema, {
    nextUpdateId: null,
    updatedAt: nowIso,
    subscribers: [],
  });
}

export function applyTelegramUpdates(
  registry: TelegramSubscribersFile,
  updates: TelegramUpdate[],
  nowIso: string,
): { registry: TelegramSubscribersFile; confirmations: Confirmation[] } {
  const subscribers = new Map(registry.subscribers.map((subscriber) => [subscriber.chatId, subscriber]));
  const confirmations: Confirmation[] = [];
  let nextUpdateId = registry.nextUpdateId;

  for (const update of updates) {
    nextUpdateId = Math.max(nextUpdateId ?? 0, update.update_id + 1);
    const message = update.message;
    if (!message?.chat) continue;
    const command = commandFromText(message.text);
    if (!command) continue;

    const chatId = String(message.chat.id);
    const existing = subscribers.get(chatId);
    const base = subscriberFromChat(message.chat, existing, nowIso);

    if (command === "start" || command === "subscribe") {
      subscribers.set(chatId, {
        ...base,
        status: "active",
        subscribedAt: existing?.subscribedAt ?? nowIso,
        lastSeenAt: nowIso,
        unsubscribedAt: null,
      });
      confirmations.push({
        chatId,
        text:
          "You're subscribed to Barometer alerts.\n" +
          "Outage and recovery notices arrive here after Barometer confirms a provider transition.\n" +
          "Send /stop to unsubscribe.",
      });
    } else if (command === "stop" || command === "unsubscribe") {
      subscribers.set(chatId, {
        ...base,
        status: "unsubscribed",
        subscribedAt: existing?.subscribedAt ?? nowIso,
        lastSeenAt: nowIso,
        unsubscribedAt: nowIso,
      });
      confirmations.push({
        chatId,
        text: "You're unsubscribed from Barometer alerts.\nSend /start to subscribe again.",
      });
    }
  }

  return {
    registry: {
      nextUpdateId,
      updatedAt: nowIso,
      subscribers: [...subscribers.values()].sort((a, b) => a.chatId.localeCompare(b.chatId)),
    },
    confirmations,
  };
}

export function countActiveSubscribers(registry: TelegramSubscribersFile): number {
  return registry.subscribers.filter((subscriber) => subscriber.status === "active").length;
}

async function writePublicSubscribeConfig(store: Store, config: TelegramSubscribeConfig): Promise<void> {
  await store.writeJson(PUBLIC_SUBSCRIBE_CONFIG_KEY, config, SHORT_CACHE);
}

function commandFromText(text: string | undefined): string | null {
  if (!text) return null;
  const match = text.trim().match(/^\/([A-Za-z_]+)(?:@[A-Za-z0-9_]+)?(?:\s|$)/);
  return match?.[1]?.toLowerCase() ?? null;
}

function subscriberFromChat(
  chat: TelegramChat,
  existing: TelegramSubscriber | undefined,
  nowIso: string,
): TelegramSubscriber {
  const chatType = chatTypeFromTelegram(chat.type);
  return {
    chatId: String(chat.id),
    chatType,
    status: existing?.status ?? "active",
    subscribedAt: existing?.subscribedAt ?? nowIso,
    lastSeenAt: nowIso,
    ...(existing?.unsubscribedAt ? { unsubscribedAt: existing.unsubscribedAt } : {}),
    ...(chat.first_name ? { firstName: chat.first_name } : {}),
    ...(chat.last_name ? { lastName: chat.last_name } : {}),
    ...(chat.username ? { username: chat.username } : {}),
    ...(chat.title ? { title: chat.title } : {}),
  };
}

function chatTypeFromTelegram(value: string): TelegramChatType {
  const parsed = TelegramChatTypeSchema.safeParse(value);
  return parsed.success ? parsed.data : "unknown";
}

async function sendConfirmations(options: TelegramSubscriptionOptions, confirmations: Confirmation[]): Promise<void> {
  for (const confirmation of confirmations) {
    try {
      await sendTelegramMessage({
        botToken: options.botToken,
        chatId: confirmation.chatId,
        text: confirmation.text,
        disableNotification: options.disableNotification,
        fetch: options.fetch,
      });
    } catch (err) {
      log({
        event: "telegram_confirmation_failed",
        chatId: confirmation.chatId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

function log(fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), ...fields }));
}
