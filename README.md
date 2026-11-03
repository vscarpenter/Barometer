# Barometer

> A weather station for the internet. Barometer reads the public status of major cloud, network, and AI
> providers every 5 minutes, normalizes their wildly different formats into one schema, and serves a clean
> static dashboard that answers a single question at a glance: **is the internet healthy right now?**

A single scheduled AWS Lambda is the only writer to a private S3 bucket; CloudFront (Origin Access Control)
serves a vanilla-TypeScript dashboard that polls static JSON. The core deployment has no runtime API or
database and runs for a few dollars a month. An optional distributed Slack installation path adds a small HTTP
API and DynamoDB table without changing the single-writer monitoring pipeline.

```
EventBridge Scheduler (every 5 min)
        │
        ▼
   Lambda (engine, Node 24)        fetch all providers concurrently → normalize → detect
        │                          transitions → debounce → alert → tier history
        ▼
   S3 (private; CloudFront OAC only)
     /status/current.json   latest snapshot            (cache 60s)
     /status/summary.json   headline + uptime windows  (cache 60s)  ← the dashboard polls this
     /status/badge.svg      embeddable status badge    (cache 60s)
     /status/badge/<id>.svg  per-provider badges        (cache 60s)
     /status/shield*.json   shields.io endpoints       (cache 60s)
     /status/state.json     alert + embed write state  (internal)
     /history/recent.json   last 48h @ 5-min + probe latency (cache 60s) ← sparklines
     /history/rollups.json  daily uptime, last 90d      (cache 60s)
     /history/incidents.json bounded incident archive   (cache 60s)
     /history/incidents.atom recent incident feed       (cache 60s)
     /history/incidents/<id>.atom per-provider feeds    (cache 60s)
     /history/storms.json   storm-front episode log     (cache 60s)
     /history/archive/…     permanent monthly climatology (cache 60s)
     /app/…                 built frontend, hashed     (immutable)
        │
        ▼
   CloudFront (OAC, HTTPS, barometer.vinny.dev) ──► Browser  (polls summary.json every 60s + on refocus)
        ▲
        └── CloudWatch alarms (Lambda errors + missing RunSuccess) ──► SNS email  (watch the watcher)
```

See [`SPEC.md`](./SPEC.md) for the full design and [`docs/superpowers/plans/`](./docs/superpowers/plans/) for the
implementation plan.

## Architecture

The system at a glance — monitored public status feeds and DNS probes in, one health reading out:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design/barometer-overview-almanac-dark.png">
  <img alt="Barometer system architecture: public provider status feeds and DNS probes polled by a scheduled AWS Lambda, normalized and written as tiered JSON to a private S3 bucket, served via CloudFront and Route 53 to a vanilla-TypeScript dashboard, with CloudWatch alarms paging an SNS email alert." src="design/barometer-overview-almanac.png">
</picture>

Inside the engine — what one 5-minute run actually does (fetch fan-out → normalize → score → write + alert):

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design/barometer-engine-almanac-dark.png">
  <img alt="Barometer engine internals: EventBridge triggers the Lambda every five minutes; adapters fetch provider feeds and DNS probes, normalize them to one schema, apply availability, relevance, and scope rules to produce the readings, then write static artifacts to S3 and run the alert state machine into SNS." src="design/barometer-engine-almanac.png">
</picture>

> Diagrams use the project's [Almanac design system](design/) (`design/tokens.css`) and follow your GitHub light/dark
> theme via `<picture>`. The source SVGs live alongside the PNGs in [`design/`](design/); the `*-dark.svg` files are the
> light SVGs remapped to the dark token set. Edit text and re-render with `rsvg-convert -w 2400 <file>.svg -o <file>.png`.

## Pages

Four pages, served from the `/app` prefix and sharing one footer (**Home · Archive · Subscribe · About**):

- **`/` — the dashboard.** The live product: the overall reading, per-provider cards, sparklines, and
  uptime windows, polling `summary.json` every 60s. It includes a US/global scope toggle and an optional
  client-side "My stack" provider filter.
- **`/archive.html` — the incident archive.** The Almanac calendar (90 days of internet weather), the
  Climatology report cards (per-provider uptime over the permanent monthly archive), and searchable active
  and resolved incidents from `history/incidents.json`, including region/relevance tags and safe upstream links.
- **`/subscribe.html` — alert subscriptions.** Public self-serve Telegram signup plus an optional native Slack
  OAuth form with all-provider or focused provider scopes.
- **`/about.html` — the live About page.** What Barometer is and how it works, and doubles as the project
  overview: a live reading-band hero, the provider set, the availability rule shown as status chips, the
  pipeline, the architecture diagram, and the source.

`/landing.html` is a meta-refresh redirect to `/about.html` — a stub kept so any stale link still resolves.
(A standalone marketing "Overview" page was merged into About; see the design note in [`CLAUDE.md`](./CLAUDE.md).)

## Providers (17 monitored sources)

AWS · Microsoft Azure · Google Cloud · Cloudflare · GitHub · OpenAI · Anthropic · Vercel · DigitalOcean ·
Akamai · Datadog · Netlify · Twilio · Zoom · Slack.
Cloudflare DNS (1.1.1.1) · Google DNS (8.8.8.8).

Eleven run on Atlassian Statuspage and share one parametrized adapter; AWS, Azure, GCP, and Slack have
bespoke adapters (AWS Health JSON — UTF‑16BE; Azure RSS; GCP incidents JSON; Slack Status API v2.0.0). Two
DNS resolvers use active DNS-over-HTTPS probes. Every status-page provider also carries a `healthProbe` —
a canonical service endpoint checked only when its status feed is unreachable, so a real outage reads as an
honest `major_outage` instead of an excluded `unknown` (and a Statuspage-platform outage can't blank six
tiles at once). The list is a one-line change in
`packages/engine/src/config/providers.ts`. (The original brief listed Fastly and GitLab; Fastly bot-blocks
automated polling and GitLab runs on Status.io rather than Statuspage, so they were swapped for Vercel and
DigitalOcean. Anthropic's status now lives at `status.claude.com`.)

## Availability rule & storm fronts

Uptime math, alerting, and the overall reading all use one classification:

| Status | Counts as |
|---|---|
| `operational` | **up** |
| `degraded`, `partial_outage`, `major_outage` | **down** |
| `maintenance`, `unknown` | **excluded** from the denominator |

Uptime % = `up / (up + down)`; planned maintenance and our own fetch failures never punish a provider's score
(empty window → `—`, never a false 100%). The overall reading is the worst-case across non-excluded providers.
The default dashboard is US-scoped, with a global toggle. Narrow product/workspace incidents can be tagged
`limited`, so they stay visible without moving the broad internet reading. The shared rules live in
`packages/types/src/availability.ts` and `packages/types/src/readings.ts`.

**Storm fronts:** when **3 or more providers are down at once**, that's one shared-infrastructure event, not
coincidence. The reading carries a `stormFront` marker (rendered as an earned strip under the headline), one
debounced storm-front alert goes out alongside the per-provider alerts, and the episode is logged to
`history/storms.json`. `maintenance`/`unknown` never count toward a storm, so Barometer's own fetch failures
can't manufacture one. The rule lives in `packages/types/src/storm.ts`.

## Public outputs

Static consumers do not need to scrape the page:

| Endpoint | Purpose |
|---|---|
| `/status/summary.json` | Dashboard contract: overall readings (incl. storm fronts), providers, active incidents, uptime windows. |
| `/status/badge.svg` | Embeddable overall status badge for READMEs and dashboards. |
| `/status/badge/<id>.svg` | Per-provider badges (e.g. `/status/badge/github.svg`). |
| `/status/shield.json` | [shields.io endpoint](https://shields.io/badges/endpoint-badge) payload for a restyleable overall badge. |
| `/status/shield/<id>.json` | Per-provider shields.io endpoint payloads. |
| `/embed.html` | Iframe-able live strip (`?theme=light\|dark\|auto`) — the one page served without frame restrictions. |
| `/history/incidents.json` | Bounded active/resolved incident archive. |
| `/history/incidents.atom` | Recent incident feed for feed readers and automations. |
| `/history/incidents/<id>.atom` | Per-provider incident feeds. |
| `/history/storms.json` | Bounded log of storm-front episodes. |
| `/history/archive/index.json` | Months available in the permanent climatology archive. |
| `/history/archive/<YYYY-MM>.json` | One frozen month of daily uptime buckets — never deleted. |

## Repository

```
packages/types/    shared zod schemas + inferred types + the availability rule
packages/engine/    Lambda: http client, adapters, normalizer, history, alerting, store, handler
packages/web/       Vite multi-page site: dashboard, archive, subscriptions, and live About page
infra/              Terraform modules, including the optional public Slack OAuth API + state
```

## Local development

Requires [Bun](https://bun.sh).

```bash
bun install
bun run test        # all packages, no network access
bun run typecheck   # strict TS across types/engine/web
bun run dryrun      # fetch all providers live + print summary.json (no S3 writes, no alerts)
bun run --filter '@barometer/web' dev   # local dashboard against demo data in packages/web/public
```

`bun run dryrun` is the fastest way to see the engine end-to-end; it runs the full fetch + normalize against
the real provider APIs and prints `summary.json` to stdout.

## Configuration

All tunables are Terraform variables (see [`infra/variables.tf`](./infra/variables.tf) and
[`infra/example.tfvars`](./infra/example.tfvars)):

| Variable | Default | Purpose |
|---|---|---|
| `domain_name` | `barometer.vinny.dev` | Custom CloudFront domain (ACM cert auto-requested in us‑east‑1) |
| `route53_zone_id` | _(required)_ | Hosted zone for the domain + cert validation |
| `alert_email` | _(required)_ | SNS subscription for outage/recovery alerts |
| `check_interval_minutes` | `5` | EventBridge Scheduler rate |
| `retention_recent_hours` | `48` | High-resolution sample window |
| `retention_rollup_days` | `90` | Daily uptime rollup window |
| `providers_json` | `""` | Optional JSON override of the provider list (else the compiled-in 17) |
| `telegram_enabled` | `false` | Also send outage/recovery alerts to Telegram |
| `telegram_bot_token` | `""` | Telegram bot token when Telegram alerts are enabled |
| `telegram_chat_id` | `""` | Telegram chat, group, or channel id to receive alerts |
| `telegram_disable_notification` | `false` | Send Telegram alerts silently |
| `telegram_subscriptions_enabled` | `false` | Enable the public `/subscribe.html` Telegram signup flow |
| `telegram_bot_username` | `""` | Public bot username used by the subscribe page |
| `alert_webhook_url` | `""` | Generic JSON webhook that receives every alert |
| `alert_webhook_secret` | `""` | Optional HMAC secret → `X-Barometer-Signature` on webhook posts |
| `slack_webhook_url` | `""` | Slack incoming webhook for alert delivery |
| `slack_subscriptions_enabled` | `false` | Create the public distributed Slack app installation flow |
| `slack_client_id` | `""` | Public Slack app client id when subscriptions are enabled |
| `discord_webhook_url` | `""` | Discord webhook for alert delivery |
| `bucket_name` | `barometer-data` | S3 bucket (names are globally unique — change this) |
| `name_prefix` | `barometer` | Prefix for resource names |

## Deploy

**Prerequisites:** Terraform ≥ 1.5, the AWS CLI authenticated to the target account, [Bun](https://bun.sh)
(for the web + Lambda build), and a Route 53 hosted zone for `domain_name` (the ACM certificate and the
alias records depend on it).

```bash
cp infra/example.tfvars infra/terraform.tfvars   # then edit route53_zone_id, alert_email, bucket_name
terraform -chdir=infra init
scripts/deploy.sh -var-file=terraform.tfvars      # builds web + lambda, applies, uploads the frontend
```

After the first apply, **confirm the SNS subscription email** AWS sends to `alert_email`, then seed the data
files (so the dashboard isn't empty until the next 5-minute tick):

```bash
scripts/seed.sh    # invokes the Lambda once
```

`scripts/deploy.sh` builds the web bundle and the Lambda zip, runs `terraform apply`, and syncs
`packages/web/dist` to the `/app` prefix with the right cache headers (hashed assets immutable; the HTML
entries — `index.html`, `archive.html`, `subscribe.html`, `about.html`, and the `landing.html` redirect —
re-uploaded `no-cache` and invalidated so deploys are picked up immediately). The engine's status/history JSON is written by the
Lambda, never by the deploy.

For infra-only changes (e.g. a provider upgrade or a Lambda runtime bump), `scripts/plan-apply.sh
-var-file=terraform.tfvars` is a review-gated alternative: it builds the Lambda bundle, runs `terraform init`,
shows the plan, and applies only the saved plan after you confirm — without re-uploading the frontend.

## Teardown

```bash
aws s3 rm "s3://$(terraform -chdir=infra output -raw bucket_id)" --recursive   # empty the bucket first
terraform -chdir=infra destroy -var-file=terraform.tfvars
```

## Observability & cost

The Lambda emits structured JSON logs (per-provider outcome, run duration) and custom CloudWatch metrics under
the `Barometer` namespace (`RunSuccess`, `RunDurationMs`, `ProvidersTotal`, status counts). The nine metrics
carry no dimensions, so they stay inside CloudWatch's 10 free custom metrics; per-provider fetch results
live in the logs. Two
alarms watch the watcher — Lambda `Errors` and a missing `RunSuccess` heartbeat — and notify the SNS topic, so
a broken Barometer pages you instead of silently serving stale green.

**Expected cost: a few dollars a month at most.** ~8,600 short Lambda invocations, tens of thousands of small
S3 writes, minimal CloudFront traffic, and SNS within the free tier.

## Alerting

Alerts fire on **state transitions only**, never repeatedly while a provider stays down. A new status must
persist for 2 consecutive checks (debounce) before it triggers; recovery requires 2 consecutive operational
checks. `maintenance` and `unknown` are "hold" states — they never alert and never count as recovery, so
planned work and transient fetch failures generate no noise. Storm fronts (≥3 providers down at once) get the
same 2-sample debounce and produce one consolidated storm-front/storm-clear notification in addition to the
per-provider alerts.

**Channels** (SNS email always; the rest are per-URL opt-ins behind the same `Notifier` seam):

- **SNS email** — always configured (`alert_email`).
- **Generic webhook** — `alert_webhook_url` receives every alert as JSON
  (`{event, providerId, displayName, status, incidentTitle?, incidentUrl?, providers?, sentAt}`); set
  `alert_webhook_secret` and posts carry `X-Barometer-Signature: sha256=<hmac-hex of the body>`.
- **Slack / Discord** — `slack_webhook_url` / `discord_webhook_url` owner-managed incoming webhooks get the alert text.
- **Telegram** — owner delivery via `telegram_enabled = true`, `telegram_bot_token`, and `telegram_chat_id`.

Public Telegram signup can be enabled with `telegram_subscriptions_enabled = true`, the same
`telegram_bot_token`, and `telegram_bot_username`. The Lambda polls Telegram updates every run, stores active
chat ids privately under `private/telegram-subscribers.json`, and publishes only non-secret signup metadata to
`status/telegram-subscribe.json`. The website's `/start` deep-link payload activates an unfiltered subscription;
subscribers can scope alerts to their stack with `/subscribe aws cloudflare`, which stores a per-chat provider
filter (bare `/subscribe` restores everything; storm-front notices always reach
everyone). Do not configure a Telegram webhook for the bot while this long-polling flow is
enabled. `terraform.tfvars` is gitignored, but Terraform state will still contain the Lambda environment value;
move the tokens/secrets to SSM/Secrets Manager if this grows beyond a single-owner deployment.

Public Slack installation is a separate opt-in path. Set `slack_subscriptions_enabled = true` and
`slack_client_id`, deploy, then populate the generated Secrets Manager container with the Slack client/signing
secrets. Visitors can choose all providers or a subset on `/subscribe.html`, authorize one workspace/channel,
and receive filtered alerts; storm-front notices always reach every subscriber. Webhook URLs are encrypted with
KMS, concurrent installs are stored in DynamoDB, and `app_uninstalled` deactivates the workspace's subscriptions.
The owner `slack_webhook_url` can remain enabled at the same time. See the
[`Public Slack distribution runbook`](./docs/slack-distribution.md) for the manifest, secret-population,
distribution, and live-verification gates.

## License

[MIT](./LICENSE) © Vinny Carpenter
