import { z } from "zod";
import { ProviderConfigSchema, type ProviderConfig } from "../adapters/types.js";

/**
 * Canonical provider list (SPEC §5). Adding a provider is a one-line change.
 * URLs verified live before wiring. Statuspage providers use the base domain
 * (the adapter appends /api/v2/summary.json); bespoke providers use the full
 * feed URL. Fastly (bot-blocked) and GitLab (Status.io, not Statuspage) from
 * the original brief were replaced with Vercel and DigitalOcean.
 */
export const PROVIDERS: ProviderConfig[] = [
  // Status-page providers. healthProbe = a canonical service endpoint used only
  // when the status feed itself is unreachable, to confirm a real outage (v2).
  { id: "aws", displayName: "AWS", type: "aws", url: "https://health.aws.amazon.com/public/currentevents", healthProbe: "https://s3.amazonaws.com" },
  { id: "azure", displayName: "Microsoft Azure", type: "azure", url: "https://azure.status.microsoft/en-us/status/feed/", healthProbe: "https://management.azure.com" },
  { id: "gcp", displayName: "Google Cloud", type: "gcp", url: "https://status.cloud.google.com/incidents.json", healthProbe: "https://storage.googleapis.com" },
  { id: "cloudflare", displayName: "Cloudflare", type: "statuspage", url: "https://www.cloudflarestatus.com", healthProbe: "https://www.cloudflare.com" },
  { id: "github", displayName: "GitHub", type: "statuspage", url: "https://www.githubstatus.com", healthProbe: "https://api.github.com" },
  {
    id: "openai",
    displayName: "OpenAI",
    type: "statuspage",
    url: "https://status.openai.com",
    healthProbe: "https://api.openai.com",
    relevance: {
      coreKeywords: ["api", "responses api", "models", "model serving", "chatgpt messages", "chatgpt login"],
      limitedKeywords: ["fedramp", "workspace analytics", "compliance log", "custom gpts", "user invites", "conversation search", "codex"],
    },
  },
  { id: "anthropic", displayName: "Anthropic", type: "statuspage", url: "https://status.claude.com", healthProbe: "https://api.anthropic.com" },
  { id: "vercel", displayName: "Vercel", type: "statuspage", url: "https://www.vercel-status.com", healthProbe: "https://vercel.com" },
  { id: "digitalocean", displayName: "DigitalOcean", type: "statuspage", url: "https://status.digitalocean.com", healthProbe: "https://api.digitalocean.com" },
  // v1.3.0 additions: edge (Akamai), observability (Datadog), app hosting
  // (Netlify), SMS/2FA (Twilio), meetings (Zoom) — all Statuspage — and Slack
  // on its own documented status API. Every status-page provider carries a
  // healthProbe so a Statuspage-platform outage degrades to an honest reading
  // (see probeFallback.ts), not six simultaneous "unknown" tiles.
  { id: "akamai", displayName: "Akamai", type: "statuspage", url: "https://www.akamaistatus.com", healthProbe: "https://www.akamai.com" },
  // status.datadoghq.com is the US1 site — the right scope for the US-first reading.
  { id: "datadog", displayName: "Datadog", type: "statuspage", url: "https://status.datadoghq.com", healthProbe: "https://api.datadoghq.com" },
  { id: "netlify", displayName: "Netlify", type: "statuspage", url: "https://www.netlifystatus.com", healthProbe: "https://www.netlify.com" },
  { id: "twilio", displayName: "Twilio", type: "statuspage", url: "https://status.twilio.com", healthProbe: "https://api.twilio.com" },
  // Zoom rehomed its Statuspage to www.zoomstatus.com; status.zoom.us only 302s there now.
  { id: "zoom", displayName: "Zoom", type: "statuspage", url: "https://www.zoomstatus.com", healthProbe: "https://zoom.us" },
  { id: "slack", displayName: "Slack", type: "slack", url: "https://slack-status.com/api/v2.0.0/current", healthProbe: "https://slack.com/api/api.test" },
  // Active DNS probes (v2): foundational-layer coverage independent of any
  // vendor status page, via each resolver's DNS-over-HTTPS JSON endpoint.
  {
    id: "cloudflare-dns",
    displayName: "Cloudflare DNS (1.1.1.1)",
    type: "probe",
    url: "https://1.1.1.1/dns-query?name=example.com&type=A",
    probe: {
      url: "https://1.1.1.1/dns-query?name=example.com&type=A",
      headers: { accept: "application/dns-json" },
      degradedMs: 1500,
    },
  },
  {
    id: "google-dns",
    displayName: "Google DNS (8.8.8.8)",
    type: "probe",
    url: "https://dns.google/resolve?name=example.com&type=A",
    probe: { url: "https://dns.google/resolve?name=example.com&type=A", degradedMs: 1500 },
  },
];

const ProvidersArraySchema = z.array(ProviderConfigSchema);

/**
 * Resolve the provider list. A BAROMETER_PROVIDERS_JSON env override (the
 * Terraform "provider list source" knob) wins when present and valid; a broken
 * override falls back to the built-in list rather than breaking the run.
 */
export function loadProviders(
  env: Record<string, string | undefined> = process.env,
): ProviderConfig[] {
  const override = env.BAROMETER_PROVIDERS_JSON;
  if (!override) return PROVIDERS;
  try {
    return ProvidersArraySchema.parse(JSON.parse(override));
  } catch {
    return PROVIDERS;
  }
}
