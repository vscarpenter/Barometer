# Plan: Public Slack OAuth subscriptions

Spec: [`../specs/2026-08-07-public-slack-oauth.md`](../specs/2026-08-07-public-slack-oauth.md).

Proceed spec to implementation without another approval gate. Use TDD for behavior, preserve the owner Slack webhook, and commit focused milestones.

## 1. Contract and pure OAuth behavior

- [ ] Add Slack OAuth state, app secret, public config, and subscription schemas in `packages/types`.
- [ ] Add provider-selection parsing, OAuth URL construction, callback result mapping, Slack response validation, and request-signature verification as pure tested functions.
- [ ] Export the new contracts through `@barometer/types`.

## 2. Subscriber persistence and secret handling

- [ ] Define a `SlackSubscriptionStore` boundary plus in-memory test implementation.
- [ ] Add a DynamoDB DocumentClient implementation with atomic state consumption, idempotent subscription upsert/deactivation, TTL, and paginated active queries.
- [ ] Add KMS webhook encryption/decryption with a team/channel encryption context.
- [ ] Add cached Secrets Manager loading for Slack client/signing secrets.

## 3. HTTP API

- [ ] Implement dependency-injected route handling for config, install, OAuth callback, and Slack events.
- [ ] Export the API Gateway v2 Lambda entry point from the engine bundle.
- [ ] Cover success, invalid input, replayed state, OAuth denial/failure, signature rejection, URL verification, and uninstall behavior.

## 4. Alert delivery

- [ ] Add `SlackSubscribersNotifier` with provider filtering and storm bypass.
- [ ] Add bounded delivery concurrency, one bounded retry for rate limits/transient failures, and terminal deactivation.
- [ ] Wire public Slack subscribers into `buildNotifierFromEnv` without changing owner webhook behavior.
- [ ] Cover store failures, decrypt failures, per-subscriber isolation, and env wiring.

## 5. Optional Terraform infrastructure

- [ ] Add an optional Slack subscriptions module: DynamoDB, KMS, Secrets Manager metadata, API Lambda, HTTP API, logs, IAM, throttling, and alarm.
- [ ] Pass subscription resources into the scheduled engine with conditional IAM/environment configuration.
- [ ] Add an optional CloudFront API origin and cache-disabled `/api/*` behavior.
- [ ] Add root variables, outputs, example configuration, and lifecycle preconditions.
- [ ] Add the distributed Slack app manifest.

## 6. Subscription UI and documentation

- [ ] Extend `/subscribe.html` from Telegram-only to alert subscriptions.
- [ ] Add the semantic Slack provider-scope form with progressive enhancement and callback feedback.
- [ ] Preserve the Almanac tokens, responsive composition, light/dark support, persistent live regions, and accessible focus/targets.
- [ ] Update navigation, README, SPEC, operational setup, privacy/storage disclosure, and deployment steps.

## 7. Verification and commits

- [ ] Commit spec and plan.
- [ ] Commit domain/API/delivery behavior after focused tests pass.
- [ ] Commit Terraform and manifest after `fmt`/`validate` pass.
- [ ] Commit UI/docs after web tests and browser verification pass.
- [ ] Run `bun run test`, `bun run typecheck`, full builds, audit, and native-arm64 Terraform validation.
- [ ] Report AWS apply, Slack secret population, Slack distribution activation, and live install as distinct remaining gates.

