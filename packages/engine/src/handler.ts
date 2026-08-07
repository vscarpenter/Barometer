import { CloudWatchClient, PutMetricDataCommand } from "@aws-sdk/client-cloudwatch";
import type { SummaryFile } from "@barometer/types";
import { fetchWithRetry } from "./http.js";
import { buildAdapters } from "./adapters/factory.js";
import { loadProviders } from "./config/providers.js";
import { S3Store } from "./store/s3.js";
import { buildNotifierFromEnv } from "./alerting/notifier.js";
import { runOnce } from "./run.js";
import { buildMetrics, METRIC_NAMESPACE } from "./metrics.js";
import { syncTelegramSubscriptionsSafe } from "./telegramSubscriptions.js";
import { createSlackApiHandler, type SlackApiEvent, type SlackApiResponse } from "./slackApi.js";
import { KmsSlackWebhookCipher, SecretsManagerSlackSecretProvider } from "./slackSecrets.js";
import { DynamoSlackSubscriptionStore } from "./slackSubscriptionStore.js";
import { SlackSubscribersNotifier } from "./slackSubscribers.js";

/**
 * Lambda entry point (EventBridge Scheduler trigger). Wires the S3 store + SNS
 * notifier from env and runs one cycle. One provider failing never fails the
 * run; only infra failures (S3/SNS) throw, surfacing to the CloudWatch Errors
 * alarm. Metrics are best-effort and never fail the run. SPEC §6, §11.
 */
export async function handler(): Promise<void> {
  const start = Date.now();
  const bucket = requireEnv("BUCKET");
  const store = new S3Store(bucket);

  const adapters = buildAdapters(loadProviders(process.env), {
    fetch: fetchWithRetry,
    now: () => new Date().toISOString(),
  });

  // Optional feature, isolated: never aborts the monitoring run (logs instead).
  await syncTelegramSubscriptionsSafe(store, process.env, new Date().toISOString());

  try {
    const summary = await runOnce({
      adapters,
      store,
      notifier: buildNotifierFromEnv(process.env, {
        store,
        slackSubscribers: publicSlackNotifier(process.env),
      }),
      now: () => new Date(),
      retentionHours: numEnv("RETENTION_RECENT_HOURS", 48),
      retentionDays: numEnv("RETENTION_ROLLUP_DAYS", 90),
    });
    const durationMs = Date.now() - start;
    log({
      event: "run_complete",
      durationMs,
      overall: summary.overall.status,
      providersOperational: summary.overall.providersOperational,
      providersTotal: summary.overall.providersTotal,
      providers: summary.providers.map((p) => ({ id: p.id, status: p.status })),
    });
    await emitMetrics(summary, durationMs);
  } catch (err) {
    log({ event: "run_failed", error: err instanceof Error ? err.message : String(err) });
    throw err; // surface to Lambda -> CloudWatch Errors alarm fires
  }
}

let cachedSlackApiHandler: ReturnType<typeof createSlackApiHandler> | undefined;

// The Dynamo and KMS clients are what is expensive to rebuild, so they persist
// across warm invocations. The notifier deliberately does not: it caches the
// subscriber list for its own lifetime, so a container-lived instance would serve
// a warm Lambda stale subscribers for hours.
let cachedSlackStore: DynamoSlackSubscriptionStore | undefined;
let cachedSlackCipher: KmsSlackWebhookCipher | undefined;

/** HTTP API entry point for public Slack installation and lifecycle callbacks. */
export async function slackSubscriptionsHandler(event: SlackApiEvent): Promise<SlackApiResponse> {
  cachedSlackApiHandler ??= createSlackApiHandler({
    clientId: requireEnv("SLACK_CLIENT_ID"),
    redirectUri: requireEnv("SLACK_OAUTH_REDIRECT_URI"),
    publicBaseUrl: requireEnv("SLACK_PUBLIC_BASE_URL"),
    providerOptions: loadProviders(process.env).map(({ id, displayName }) => ({ id, displayName })),
    store: new DynamoSlackSubscriptionStore(requireEnv("SLACK_SUBSCRIPTIONS_TABLE")),
    cipher: new KmsSlackWebhookCipher(requireEnv("SLACK_WEBHOOK_KMS_KEY_ARN")),
    secrets: new SecretsManagerSlackSecretProvider(requireEnv("SLACK_APP_SECRET_ARN")),
  });
  return cachedSlackApiHandler(event);
}

function publicSlackNotifier(
  env: Record<string, string | undefined>,
): SlackSubscribersNotifier | undefined {
  if (!truthy(env.SLACK_SUBSCRIPTIONS_ENABLED)) return undefined;
  cachedSlackStore ??= new DynamoSlackSubscriptionStore(requireEnv("SLACK_SUBSCRIPTIONS_TABLE"));
  cachedSlackCipher ??= new KmsSlackWebhookCipher(requireEnv("SLACK_WEBHOOK_KMS_KEY_ARN"));
  return new SlackSubscribersNotifier({ store: cachedSlackStore, cipher: cachedSlackCipher });
}

async function emitMetrics(summary: SummaryFile, durationMs: number): Promise<void> {
  try {
    await new CloudWatchClient({}).send(
      new PutMetricDataCommand({
        Namespace: METRIC_NAMESPACE,
        MetricData: buildMetrics(summary, durationMs),
      }),
    );
  } catch (err) {
    log({ event: "metrics_failed", error: err instanceof Error ? err.message : String(err) });
  }
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

function numEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function truthy(value: string | undefined): boolean {
  return value === "1" || value?.toLowerCase() === "true";
}

function log(fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), ...fields }));
}
