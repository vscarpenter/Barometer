import { z } from "zod";

export const TelegramChatTypeSchema = z.enum(["private", "group", "supergroup", "channel", "unknown"]);
export type TelegramChatType = z.infer<typeof TelegramChatTypeSchema>;

export const TelegramSubscriberStatusSchema = z.enum(["active", "unsubscribed"]);
export type TelegramSubscriberStatus = z.infer<typeof TelegramSubscriberStatusSchema>;

export const TelegramSubscriberSchema = z.object({
  chatId: z.string(),
  chatType: TelegramChatTypeSchema,
  status: TelegramSubscriberStatusSchema,
  subscribedAt: z.string(),
  lastSeenAt: z.string(),
  unsubscribedAt: z.string().nullable().optional(),
  /** Provider-id filter from `/subscribe aws cloudflare`; absent = all providers. */
  providers: z.array(z.string()).optional(),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  username: z.string().optional(),
  title: z.string().optional(),
});
export type TelegramSubscriber = z.infer<typeof TelegramSubscriberSchema>;

// /private/telegram-subscribers.json — private subscriber registry owned by the Lambda.
export const TelegramSubscribersFileSchema = z.object({
  nextUpdateId: z.number().int().nonnegative().nullable(),
  updatedAt: z.string(),
  subscribers: z.array(TelegramSubscriberSchema),
});
export type TelegramSubscribersFile = z.infer<typeof TelegramSubscribersFileSchema>;

// /status/telegram-subscribe.json — public, non-secret config for the subscribe page.
export const TelegramSubscribeConfigSchema = z.object({
  enabled: z.boolean(),
  botUsername: z.string().nullable(),
  subscriberCount: z.number().int().nonnegative(),
  updatedAt: z.string(),
});
export type TelegramSubscribeConfig = z.infer<typeof TelegramSubscribeConfigSchema>;
