# v1.3.0 — Six New Providers + Five Capabilities

Date: 2026-08-07

## Goal

Grow the monitored set from 11 to 17 sources and add five capabilities from the app review:
storm-front detection, the permanent climatology archive, new alert channels with per-stack
Telegram subscriptions, probe latency trends, and embeddable outputs.

## 1. Providers (11 → 17)

New entries in `packages/engine/src/config/providers.ts`:

| id | displayName | type | url |
|---|---|---|---|
| `akamai` | Akamai | statuspage | `https://www.akamaistatus.com` |
| `datadog` | Datadog | statuspage | `https://status.datadoghq.com` |
| `netlify` | Netlify | statuspage | `https://www.netlifystatus.com` |
| `twilio` | Twilio | statuspage | `https://status.twilio.com` |
| `zoom` | Zoom | statuspage | `https://www.zoomstatus.com` (rehomed from `status.zoom.us`) |
| `slack` | Slack | **slack** (new bespoke) | `https://slack-status.com/api/v2.0.0/current` |

- **Slack adapter** (`adapters/slack.ts`, type `"slack"`): documented Slack Status API v2.0.0.
  Mapping: active incident `type: "outage"` → `major_outage`; `type: "incident"` → `degraded`;
  `type: "notice"` → informational only (never moves status). No region data → fail-open
  (US-relevant). Never throws; malformed/unreachable → `unknown`. Fixtures healthy + incident +
  outage. Conditional GET via `fetchConditionally`.
- **healthProbe** (probe-fallback decorator) for every status-page provider, old and new — the
  Statuspage-concentration fix: akamai→`www.akamai.com`, datadog→`api.datadoghq.com`,
  netlify→`www.netlify.com`, twilio→`api.twilio.com`, zoom→`zoom.us`,
  slack→`slack.com/api/api.test`, openai→`api.openai.com`, anthropic→`api.anthropic.com`,
  vercel→`vercel.com`, digitalocean→`api.digitalocean.com`. (4xx = reachable = status feed
  hiccup, per existing probeFallback semantics.)
- Endpoints follow the documented formats; Datadog was verified live. **The user runs
  `bun run dryrun` before deploy** to live-verify all six (the sandbox blocks their domains).

## 2. Storm front (correlated multi-provider events)

- `packages/types/src/storm.ts`: `STORM_FRONT_THRESHOLD = 3`; `detectStormFront(snapshots, scope)`
  → `{ providersDown, providerIds } | null` counting scoped statuses whose class is `down`.
  `OverallReading` gains optional `stormFront` (absent = no storm; backward compatible).
- Alerting: `state.json` gains optional `storm` state `{ active, pendingActive, consecutiveCount,
  lastTransitionAt }`; 2-sample symmetric debounce on the detection (same knob as providers).
  New notification kinds `storm-front` / `storm-clear` carrying the down provider names.
  **Per-provider alerts are NOT suppressed** — the storm alert is additive context (suppression
  risks losing outage/recovery pairing).
- History: `history/storms.json` — bounded (50) episode log `{ startedAt, endedAt, peak, providerIds }`
  driven by the debounced transitions; peak/ids updated while active.
- Web: reading band renders a storm strip when `overall.stormFront` is present (live detection,
  undebounced — display honesty; alerts stay debounced): "Storm front: N providers down at once —
  likely a shared-infrastructure event."

## 3. Climatology (permanent memory + report cards)

- Engine (`archive.ts`, pure): `history/archive/YYYY-MM.json` `{ month, days: DayBucket[] }`
  extracted from rollups for the current month every run, plus the previous month during the
  first 2 days of a new month (final freeze). `history/archive/index.json` `{ months: [] }`
  merged + written when changed. Rollups stay the bounded fast tier; archive months are never
  deleted.
- Web (archive page): "Climatology" section — per-provider report cards from the archived months:
  months of record, measured days, overall uptime, down days, worst day (date + uptime); incident
  count + median resolved duration from `incidents.json`, captioned as coming from the bounded
  incident archive.

## 4. Alert channels + per-stack subscriptions

- `WebhookNotifier`: POST JSON `{ event, providerId, displayName, status, incidentTitle?,
  incidentUrl?, providers?, sentAt }`; optional `X-Barometer-Signature: sha256=<hmac-hex>` when a
  secret is set; non-2xx throws (CompositeNotifier already handles partial failure).
- `SlackWebhookNotifier` / `DiscordWebhookNotifier`: incoming-webhook formats (`{text}` / `{content}`).
- Env/Terraform: `ALERT_WEBHOOK_URL` + `ALERT_WEBHOOK_SECRET`, `SLACK_WEBHOOK_URL`,
  `DISCORD_WEBHOOK_URL` (all optional; sensitive vars).
- Per-provider Atom feeds `history/incidents/<id>.atom`, written every persist run like the global
  feed so the URL exists (even empty) the moment a provider is configured — a reader can subscribe
  before the first incident. (Superseded the earlier write-on-change idea: guaranteed presence
  beats sub-dollar S3 savings.)
- Telegram: `/subscribe aws cloudflare` scopes a chat to those providers (`providers?: string[]`
  on the subscriber record; absent = all). Unknown ids are named in the confirmation; bare
  `/subscribe` clears the filter. Broadcast skips subscribers whose filter excludes the
  notification's provider; storm notifications go to everyone. Subscribe page documents the syntax.

## 5. Pressure trends (probe latency)

- `ProviderSnapshot` gains optional `latencyMs` (probes only). `recent.json` samples gain optional
  `l` map (id → ms). Card tiles render a latency line (current + p95 + trend sparkline) when
  history exists, labelled as measured from Barometer's single us-east-1 vantage point.

## 6. Embeds

- `status/badge/<id>.svg` per-provider badges + `status/shield.json` and `status/shield/<id>.json`
  (shields.io endpoint schema). Overall shield written every run; per-provider badge/shield only
  when that provider's status changed (previous snapshot comparison).
- `/embed.html`: compact iframe-able strip (overall icon + weather word + count + provider dots),
  polls summary.json, `?theme=light|dark` override, links back to the site. New Vite input; added
  to deploy.sh no-cache list; CloudFront gets an `embed.html` behavior with a second response-headers
  policy that omits `frame-ancestors` / X-Frame-Options so it can be framed (all other pages keep DENY).

## Constraints

- All new files land under existing IAM prefixes (`status/*`, `history/*`) — no IAM changes.
- Every schema change is optional-field only: previously written JSON must still validate.
- Adapters never throw; one provider failing never fails the run. No new runtime dependencies.
- Tests: vitest, no network, fixtures for the Slack adapter; typecheck strict.
- Terraform `validate` only (plan/apply is run by the user; sandbox limitation).

## Out of scope

- Provider-level headline weighting/tiers (watch item as the set grows — documented in CLAUDE.md).
- Suppressing per-provider alerts during storms; latency-based alerting; almanac calendar paging
  beyond 90 days (climatology cards cover the long view for now).

## Acceptance

- 17 providers fetched; dryrun prints all of them; six new ones normalize per mapping.
- Storm of ≥3 down providers → stormFront in summary + one debounced storm-front alert +
  episode recorded; recovery emits storm-clear and closes the episode.
- Month files + index appear and freeze correctly across a month boundary (unit-tested).
- Webhook/Slack/Discord notifiers deliver every notification kind; Telegram provider filter
  scopes broadcasts; per-provider Atom feeds validate and only write on change.
- Probe latency lands in recent.json and renders on DNS tiles.
- Badges/shields render safe SVG/JSON; embed page renders from summary.json.
- `bun run test` + `bun run typecheck` green; `terraform validate` green.
