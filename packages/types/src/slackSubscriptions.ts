import { z } from "zod";

const SlackIdSchema = z.string().min(1).max(128);
const ProviderIdSchema = z.string().regex(/^[a-z0-9-]+$/).max(64);
const IsoDateSchema = z.string().datetime({ offset: true });

export const SlackSubscriptionStatusSchema = z.enum(["active", "inactive"]);
export type SlackSubscriptionStatus = z.infer<typeof SlackSubscriptionStatusSchema>;

export const SlackInactiveReasonSchema = z.enum(["app_uninstalled", "webhook_revoked", "delivery_terminal"]);
export type SlackInactiveReason = z.infer<typeof SlackInactiveReasonSchema>;

export const SlackSubscriptionSchema = z.object({
  teamId: SlackIdSchema,
  teamName: z.string().min(1).max(256),
  channelId: SlackIdSchema,
  channelName: z.string().min(1).max(256),
  webhookCiphertext: z
    .string()
    .min(16)
    .refine((value) => !/^https?:\/\//i.test(value), "Expected encrypted Slack webhook ciphertext"),
  providers: z.array(ProviderIdSchema).min(1).max(100).optional(),
  status: SlackSubscriptionStatusSchema,
  installedAt: IsoDateSchema,
  updatedAt: IsoDateSchema,
  inactiveReason: SlackInactiveReasonSchema.optional(),
});
export type SlackSubscription = z.infer<typeof SlackSubscriptionSchema>;

export const SlackOAuthStateSchema = z.object({
  stateHash: z.string().regex(/^[a-f0-9]{64}$/),
  providers: z.array(ProviderIdSchema).min(1).max(100).optional(),
  createdAt: IsoDateSchema,
  expiresAt: z.number().int().positive(),
});
export type SlackOAuthState = z.infer<typeof SlackOAuthStateSchema>;

export const SlackAppSecretSchema = z.object({
  clientSecret: z.string().min(1),
  signingSecret: z.string().min(1),
});
export type SlackAppSecret = z.infer<typeof SlackAppSecretSchema>;

export const SlackProviderOptionSchema = z.object({
  id: ProviderIdSchema,
  displayName: z.string().min(1).max(256),
});
export type SlackProviderOption = z.infer<typeof SlackProviderOptionSchema>;

export const SlackSubscribeConfigSchema = z.object({
  enabled: z.boolean(),
  installPath: z.string().startsWith("/"),
  providers: z.array(SlackProviderOptionSchema),
});
export type SlackSubscribeConfig = z.infer<typeof SlackSubscribeConfigSchema>;

