# Plan: Public Slack OAuth subscriptions

Spec: [`../specs/2026-08-07-public-slack-oauth.md`](../specs/2026-08-07-public-slack-oauth.md).

Proceed spec to implementation without another approval gate. Use TDD for behavior, preserve the owner Slack webhook, and commit focused milestones.

## 1. Contract and pure OAuth behavior

- [x] Add Slack OAuth state, app secret, public config, and subscription schemas in `packages/types`.
- [x] Add provider-selection parsing, OAuth URL construction, callback result mapping, Slack response validation, and request-signature verification as pure tested functions.
- [x] Export the new contracts through `@barometer/types`.

## 2. Subscriber persistence and secret handling

- [x] Define a `SlackSubscriptionStore` boundary plus in-memory test implementation.
- [x] Add a DynamoDB DocumentClient implementation with atomic state consumption, idempotent subscription upsert/deactivation, TTL, and paginated active queries.
- [x] Add KMS webhook encryption/decryption with a team/channel encryption context.
- [x] Add cached Secrets Manager loading for Slack client/signing secrets.

## 3. HTTP API

- [x] Implement dependency-injected route handling for config, install, OAuth callback, and Slack events.
- [x] Export the API Gateway v2 Lambda entry point from the engine bundle.
- [x] Cover success, invalid input, replayed state, OAuth denial/failure, signature rejection, URL verification, and uninstall behavior.

## 4. Alert delivery

- [x] Add `SlackSubscribersNotifier` with provider filtering and storm bypass.
- [x] Add bounded delivery concurrency, one bounded retry for rate limits/transient failures, and terminal deactivation.
- [x] Wire public Slack subscribers into `buildNotifierFromEnv` without changing owner webhook behavior.
- [x] Cover store failures, decrypt failures, per-subscriber isolation, and env wiring.

## 5. Optional Terraform infrastructure

- [x] Add an optional Slack subscriptions module: DynamoDB, KMS, Secrets Manager metadata, API Lambda, HTTP API, logs, IAM, throttling, and alarm.
- [x] Pass subscription resources into the scheduled engine with conditional IAM/environment configuration.
- [x] Add an optional CloudFront API origin and cache-disabled `/api/*` behavior.
- [x] Add root variables, outputs, example configuration, and lifecycle preconditions.
- [x] Add the distributed Slack app manifest.

## 6. Subscription UI and documentation

- [x] Extend `/subscribe.html` from Telegram-only to alert subscriptions.
- [x] Add the semantic Slack provider-scope form with progressive enhancement and callback feedback.
- [x] Preserve the Almanac tokens, responsive composition, light/dark support, persistent live regions, and accessible focus/targets.
- [x] Update navigation, README, SPEC, operational setup, privacy/storage disclosure, and deployment steps.

## 7. Verification and commits

- [x] Commit spec and plan.
- [x] Commit domain/API/delivery behavior after focused tests pass.
- [x] Commit Terraform and manifest after `fmt`/`validate` pass.
- [x] Commit UI/docs after web tests and browser verification pass.
- [x] Run `bun run test`, `bun run typecheck`, full builds, audit, and native-arm64 Terraform validation.
- [x] Report AWS apply, Slack secret population, Slack distribution activation, and live install as distinct remaining gates.
