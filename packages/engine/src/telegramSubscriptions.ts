import {
  TelegramChatTypeSchema,
  TelegramSubscribersFileSchema,
  type TelegramChatType,
  type TelegramSubscriber,
  type TelegramSubscribersFile,
  type TelegramSubscribeConfig,
} from "@barometer/types";
import type { Store } from "./store/types.js";
import { loadProviders } from "./config/providers.js";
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
  /** Valid provider ids for `/subscribe <providers>` filters. */
  providerIds?: string[];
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
    providerIds: loadProviders(env).map((provider) => provider.id),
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

/**
 * Handler-facing entry point. The subscription sync is an optional feature:
 * no failure in it — env/username parsing, Telegram I/O, or S3 — may ever
 * abort the core monitoring run, so everything is caught and logged here.
 */
export async function syncTelegramSubscriptionsSafe(
  store: Store,
  env: Record<string, string | undefined>,
  nowIso: string,
  fetch?: TelegramFetchLike,
): Promise<void> {
  try {
    await syncTelegramSubscriptions(store, telegramSubscriptionOptionsFromEnv(env, fetch), nowIso);
  } catch (err) {
    log({
      event: "telegram_subscription_sync_failed",
      error: err instanceof Error ? err.message : String(err),
    });
  }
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
    const applied = applyTelegramUpdates(registry, updates, nowIso, options.botUsername, options.providerIds ?? []);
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
  // Strict read: this key is the sole copy of irreplaceable state (Telegram
  // won't re-deliver confirmed updates), so a transient read failure must
  // throw rather than masquerade as "no subscribers yet" and get written back.
  const file = await store.readJsonStrict(PRIVATE_SUBSCRIBERS_KEY, TelegramSubscribersFileSchema);
  return file ?? { nextUpdateId: null, updatedAt: nowIso, subscribers: [] };
}

export function applyTelegramUpdates(
  registry: TelegramSubscribersFile,
  updates: TelegramUpdate[],
  nowIso: string,
  botUsername: string,
  providerIds: string[] = [],
): { registry: TelegramSubscribersFile; confirmations: Confirmation[] } {
  const subscribers = new Map(registry.subscribers.map((subscriber) => [subscriber.chatId, subscriber]));
  const confirmations: Confirmation[] = [];
  let nextUpdateId = registry.nextUpdateId;

  for (const update of updates) {
    nextUpdateId = Math.max(nextUpdateId ?? 0, update.update_id + 1);
    const message = update.message;
    if (!message?.chat) continue;
    const command = commandFromText(message.text, botUsername);
    if (!command) continue;

    const chatId = String(message.chat.id);
    const existing = subscribers.get(chatId);
    const base = subscriberFromChat(message.chat, existing, nowIso);

    if (command.name === "start" || command.name === "subscribe") {
      // `/start <payload>` receives acquisition/deep-link metadata such as the
      // website's `barometer` token; only `/subscribe` treats args as provider
      // ids. Bare `/subscribe` and every `/start` reset to everything.
      const filterArgs = command.name === "subscribe" ? command.args : [];
      const { selected, unknown } = providerFilter(filterArgs, providerIds);
      subscribers.set(chatId, {
        ...base,
        status: "active",
        subscribedAt: existing?.subscribedAt ?? nowIso,
        lastSeenAt: nowIso,
        unsubscribedAt: null,
        ...(selected.length > 0 ? { providers: selected } : {}),
      });
      confirmations.push({
        chatId,
        text: subscribeConfirmation(selected, unknown, providerIds),
      });
    } else if (command.name === "stop" || command.name === "unsubscribe") {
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

function commandFromText(
  text: string | undefined,
  botUsername: string,
): { name: string; args: string[] } | null {
  if (!text) return null;
  const match = text.trim().match(/^\/([A-Za-z_]+)(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  // Telegram delivers every /-prefixed group message to every bot in the chat;
  // a command explicitly addressed to a different bot is not for us.
  const mention = match[2];
  if (mention && mention.toLowerCase() !== botUsername.toLowerCase()) return null;
  const args = (match[3] ?? "")
    .split(/[\s,]+/)
    .map((arg) => arg.trim())
    .filter(Boolean);
  return { name: match[1]!.toLowerCase(), args };
}

/** Split `/subscribe` args into known provider ids and everything else. */
function providerFilter(args: string[], providerIds: string[]): { selected: string[]; unknown: string[] } {
  const requested = [...new Set(args.map((arg) => arg.toLowerCase()))];
  const valid = new Set(providerIds);
  return {
    selected: requested.filter((id) => valid.has(id)),
    unknown: requested.filter((id) => !valid.has(id)),
  };
}

function subscribeConfirmation(selected: string[], unknown: string[], providerIds: string[]): string {
  const lines: string[] = [];
  if (selected.length > 0) {
    lines.push(`You're subscribed to Barometer alerts for: ${selected.join(", ")}.`);
    lines.push("Storm-front notices (several providers down at once) are always included.");
    lines.push("Send /subscribe with no providers for everything; /stop to unsubscribe.");
  } else {
    lines.push("You're subscribed to Barometer alerts.");
    lines.push("Outage and recovery notices arrive here after Barometer confirms a provider transition.");
    lines.push("Scope to your stack with /subscribe <providers> (e.g. /subscribe aws cloudflare); /stop to unsubscribe.");
  }
  if (unknown.length > 0) {
    lines.push(`Ignored unknown providers: ${unknown.join(", ")}.`);
    if (providerIds.length > 0) lines.push(`Available: ${providerIds.join(", ")}.`);
  }
  return lines.join("\n");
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
