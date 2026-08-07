# Design: Public Slack OAuth subscriptions

**Date:** 2026-08-07
**Status:** Approved in conversation; implement continuously through verification.
**Scope:** Convert Barometer's owner-only Slack webhook into an optional distributed Slack app installation flow with public, provider-filtered channel subscriptions.

## Goal

Let any Slack workspace install Barometer into a chosen channel without copying a webhook secret. Subscribers choose all providers or a subset before Slack authorization, receive the same debounced outage/recovery/storm notifications as other channels, and can remove access by uninstalling the Slack app.

The existing owner webhook remains supported. Public Slack subscriptions are a separate opt-in feature and do not change Barometer's availability or alert-state rules.

## User flow

1. A visitor opens `/subscribe.html` and selects **All providers** or a provider subset.
2. A semantic HTML form posts to `/api/slack/install`.
3. The API stores a single-use, hashed OAuth state with the selected providers and a 10-minute TTL, then redirects to Slack with only the `incoming-webhook` scope.
4. Slack lets the visitor choose a workspace and channel, then redirects to `/api/slack/oauth/callback` with `code` and `state`.
5. The callback atomically consumes the state, exchanges the code through `oauth.v2.access`, validates the returned Slack webhook, encrypts it with KMS, and upserts the workspace/channel subscription.
6. Barometer posts a confirmation into the selected Slack channel and redirects the browser back to a success state on `/subscribe.html`.
7. Reinstalling into the same workspace/channel replaces its preferences and webhook. Uninstalling the Slack app deactivates every subscription for that workspace.

The form works without client-side submission code. JavaScript progressively reveals provider choices, loads availability, and renders callback success/error states.

## Architecture

### New synchronous boundary

Public OAuth cannot run inside the five-minute scheduled engine. Add an optional HTTP API and dedicated Lambda with these routes:

| Route | Method | Purpose |
|---|---|---|
| `/api/slack/config` | GET | Public feature state and provider list for the subscribe page. |
| `/api/slack/install` | POST | Validate provider selection, create OAuth state, redirect to Slack. |
| `/api/slack/oauth/callback` | GET | Consume state, exchange code, persist subscription, confirm install. |
| `/api/slack/events` | POST | Verify Slack signatures, answer URL verification, handle `app_uninstalled`. |

CloudFront forwards `/api/*` to API Gateway with caching disabled and all query strings forwarded. The existing S3 app/data origins and security policies remain unchanged.

### Subscriber state

Do not store public Slack subscriptions in S3. Telegram's S3 registry is safe only because the scheduled engine is its sole writer; concurrent OAuth callbacks would create read-modify-write races.

Use one on-demand DynamoDB table with `pk`/`sk`, TTL, point-in-time recovery, and KMS encryption:

- OAuth state: `pk=STATE#<sha256(state)>`, `sk=STATE`, selected provider ids, created time, `expiresAt`.
- Subscription: `pk=TEAM#<teamId>`, `sk=CHANNEL#<channelId>`, display fields, encrypted webhook, provider filter, status, timestamps.
- An active-status GSI supports paginated delivery queries.

Raw OAuth state, webhook URLs, Slack client secrets, and signing secrets are never logged. The webhook ciphertext uses a KMS encryption context bound to the application, team, and channel.

### Secrets

Terraform creates the Slack app secret container but not a secret value. The deployer writes JSON containing `clientSecret` and `signingSecret` after apply. The Slack client id is non-secret configuration. Lambdas retrieve and cache the secret at runtime; no Slack secret is placed in Lambda environment variables or committed files.

## Domain model

Add runtime-validated types for:

```ts
type SlackSubscription = {
  teamId: string;
  teamName: string;
  channelId: string;
  channelName: string;
  webhookCiphertext: string;
  providers?: string[]; // absent = all providers
  status: "active" | "inactive";
  installedAt: string;
  updatedAt: string;
  inactiveReason?: string;
};
```

OAuth state is single-use. A replay sees no record and fails closed. Provider ids are validated against the configured provider set on the server even if the browser form is bypassed.

## Delivery behavior

Add `SlackSubscribersNotifier` behind the existing `Notifier` seam:

- Query all active subscriptions with SDK pagination.
- Deliver provider alerts only when the subscription has no filter or contains that provider.
- Deliver `storm-front` and `storm-clear` to every active subscriber.
- Decrypt only the webhook currently being delivered.
- Use bounded parallel sends and a 10-second request timeout.
- Retry `429` and transient `5xx` responses once with bounded delay.
- Mark terminal revoked/missing webhook responses inactive without failing healthy deliveries.
- Log structured delivery failures without webhook URLs and continue other subscribers.

The owner-level `slack_webhook_url` remains independent and may be enabled at the same time.

## Slack lifecycle and distribution

The repository includes a Slack app manifest requesting only `incoming-webhook`, registering the OAuth redirect and Events API URL, and subscribing to `app_uninstalled`.

After AWS deployment and secret population, the remaining external activation is:

1. Apply/update the manifest in Slack.
2. Complete Slack's distribution checklist.
3. Activate unlisted public distribution.
4. Run a real install into a test channel, verify the confirmation, and then test an alert transition.

Marketplace listing is explicitly out of scope; unlisted public distribution is sufficient for anyone with the install link.

## Subscription page

Extend the existing Almanac subscription surface rather than create a second page:

- Rename the page-level framing from Telegram-specific to **Alert subscriptions**.
- Keep Telegram as one delivery option.
- Add one distinct Slack install section with a native `<form>`, `<fieldset>`, radios for all/custom scope, and labeled provider checkboxes.
- Default to all providers.
- Keep the submit action enabled until submission starts; then prevent double submission while preserving its label/status.
- Use the existing persistent live region for loading, success, and error feedback.
- Preserve keyboard order, visible focus, 44px targets, light/dark tokens, and responsive single-column behavior.
- Render callback values only through `textContent`; error codes map to fixed local copy.

## Failure behavior

- Disabled public Slack feature: the Slack section says it is not open and has no install action.
- Invalid provider input: `400`, no OAuth state created.
- Missing/expired/replayed state: redirect with fixed `state_invalid` error code.
- Slack denied authorization: redirect with fixed `access_denied` code.
- Slack token exchange or malformed webhook: redirect with fixed `oauth_failed` code; secrets stay out of response/logs.
- Event signature invalid/stale: `401`.
- Duplicate Slack event: deactivation is idempotent.
- DynamoDB/KMS/Secrets Manager failure: structured server log and generic browser error.

## Infrastructure and operations

The entire feature is guarded by `slack_subscriptions_enabled = false` by default. Enabling it creates:

- DynamoDB subscriber/state table.
- Customer-managed KMS key and alias.
- Secrets Manager secret metadata.
- HTTP API, API Lambda, log group, throttled default stage, and least-privilege role.
- CloudFront API origin and `/api/*` behavior.
- API Lambda error alarm targeting the existing SNS topic.

The scheduled engine receives table/key identifiers only when enabled and gets the minimum DynamoDB/KMS permissions needed for delivery.

## Verification

- Pure OAuth routing/state/signature tests.
- DynamoDB store command tests plus in-memory behavioral tests.
- KMS encryption-context tests.
- Subscriber filtering, retry, and terminal-deactivation tests.
- API handler route/error tests with injected dependencies.
- Subscription-page rendering, progressive enhancement, callback-state, keyboard/semantic, and smoke tests.
- Full test/typecheck/build suite.
- Terraform format and validate using native arm64 Terraform.
- Local browser verification at desktop and mobile widths.
- Live OAuth/install verification remains a named deployment gate until AWS apply, Slack secret population, and Slack dashboard activation are complete.

## Out of scope

- Slack Marketplace submission.
- Slash commands or interactive message buttons.
- A standalone Barometer user account or cross-channel identity.
- Migrating Telegram subscribers to DynamoDB.
- Guaranteed replay of a public-channel delivery after another notifier already succeeded.

