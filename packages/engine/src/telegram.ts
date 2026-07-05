import { z } from "zod";

export type TelegramFetchLike = (
  url: string,
  init: {
    method: "POST";
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

// The Telegram calls run ahead of the status pipeline inside a 60s Lambda;
// without a client-side bound a hung connection would burn the whole run
// (undici's defaults far exceed the Lambda timeout).
const TELEGRAM_TIMEOUT_MS = 10_000;

const TelegramChatSchema = z.object({
  id: z.union([z.number(), z.string()]),
  type: z.string(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  username: z.string().optional(),
  title: z.string().optional(),
});

const TelegramMessageSchema = z.object({
  message_id: z.number().int(),
  chat: TelegramChatSchema,
  text: z.string().optional(),
});

export const TelegramUpdateSchema = z.object({
  update_id: z.number().int().nonnegative(),
  message: TelegramMessageSchema.optional(),
});
export type TelegramUpdate = z.infer<typeof TelegramUpdateSchema>;

const TelegramGetUpdatesResponseSchema = z.object({
  ok: z.literal(true),
  result: z.array(TelegramUpdateSchema),
});

const TelegramOkResponseSchema = z.object({
  ok: z.literal(true),
});

export interface SendTelegramMessageOptions {
  botToken: string;
  chatId: string;
  text: string;
  disableNotification?: boolean;
  fetch?: TelegramFetchLike;
}

export async function sendTelegramMessage(options: SendTelegramMessageOptions): Promise<void> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const response = await fetchImpl(`https://api.telegram.org/bot${options.botToken}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: options.chatId,
      text: options.text,
      disable_notification: options.disableNotification ?? false,
    }),
    signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
  });

  if (!response.ok) throw new Error(await telegramError("sendMessage", response));

  try {
    TelegramOkResponseSchema.parse(await response.json());
  } catch {
    throw new Error("Telegram sendMessage returned an unexpected response");
  }
}

export interface GetTelegramUpdatesOptions {
  botToken: string;
  offset: number | null;
  fetch?: TelegramFetchLike;
}

export async function getTelegramUpdates(options: GetTelegramUpdatesOptions): Promise<TelegramUpdate[]> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const body: Record<string, unknown> = {
    timeout: 0,
    allowed_updates: ["message"],
  };
  if (options.offset !== null) body.offset = options.offset;

  const response = await fetchImpl(`https://api.telegram.org/bot${options.botToken}/getUpdates`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
  });

  if (!response.ok) throw new Error(await telegramError("getUpdates", response));

  const json = await response.json();
  const parsed = TelegramGetUpdatesResponseSchema.safeParse(json);
  if (!parsed.success) {
    if (
      json &&
      typeof json === "object" &&
      "description" in json &&
      typeof json.description === "string"
    ) {
      throw new Error(`Telegram getUpdates failed: ${json.description}`);
    }
    throw new Error("Telegram getUpdates returned an unexpected response");
  }
  return parsed.data.result;
}

export function truthy(value: string | undefined): boolean {
  return value === "1" || value?.toLowerCase() === "true" || value?.toLowerCase() === "yes";
}

export function requireEnv(env: Record<string, string | undefined>, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

export async function telegramError(
  method: "sendMessage" | "getUpdates",
  response: Pick<Awaited<ReturnType<TelegramFetchLike>>, "status" | "json" | "text">,
): Promise<string> {
  const description = await telegramErrorDescription(response);
  return `Telegram ${method} failed (${response.status})${description ? `: ${description}` : ""}`;
}

async function telegramErrorDescription(
  response: Pick<Awaited<ReturnType<TelegramFetchLike>>, "json" | "text">,
): Promise<string> {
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
