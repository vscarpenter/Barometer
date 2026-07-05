# Design: Barometer usefulness layer

**Date:** 2026-07-05
**Status:** Approved by user request: implement review features 1-5; notifier expansion deferred.
**Scope:** Core-impact scoring, personal stack mode, US/global view toggle, incident archive page, and public static outputs.

## Goal

Make Barometer more useful without changing its operating model: a single scheduled writer publishes static artifacts to S3, and the dashboard remains a read-only vanilla TypeScript app.

The current v2 baseline already has active DNS probes, health-probe fallback, incident archiving, 90-day bars, provider dialogs, and a U.S.-scoped reading. The next layer should answer three questions better:

- **Does this incident matter to the broad internet reading?**
- **Does this affect the stack I personally care about?**
- **Can another tool consume Barometer without scraping the page?**

Notifier expansion (Telegram, Slack, webhooks) stays out of scope for the next cycle.

## Decisions

| Feature | Decision | Rationale |
|---|---|---|
| Core-impact scoring | Add provider-level relevance rules and mark each incident as `core` or `limited`. Only `core` incidents move the default headline. Limited incidents remain visible and tagged. | Prevents narrow product/workspace incidents from turning the whole weather station stormy. |
| Region toggle | Preserve `status` as the default U.S. scoped status, and add `statusByScope: { us, global }`. The web can switch the current reading without changing the existing default contract. | Keeps backwards compatibility with existing JSON consumers while allowing a global view. |
| Personal stack mode | Client-side preference: selected provider ids, persisted in `localStorage`, encoded in query params as `?scope=global&stack=github,openai`. | No server, auth, or database. Shared URLs carry the same view. |
| Archive page | Add `/archive.html`, backed by `history/incidents.json`, with searchable/filterable active + resolved incidents. | The archive already exists; promote it from dialog-only detail into a useful history surface. |
| Public outputs | Engine writes `/status/badge.svg` and `/history/incidents.atom`; README documents the JSON, SVG, and Atom endpoints. | Makes Barometer useful in README badges, feed readers, dashboards, and other automations. |

## Data model

### Incident relevance

`Incident` gains:

```ts
relevance?: "core" | "limited";
relevanceReason?: string;
components?: string[];
```

Omitted `relevance` means `core` for backwards compatibility. A `limited` incident is not counted in headline/status derivation but remains visible in cards, dialogs, and archive output.

Provider config gains optional relevance rules:

```ts
relevance?: {
  coreKeywords?: string[];
  limitedKeywords?: string[];
}
```

Rules match lowercase text from title + component names. Precedence:

1. `limitedKeywords` match and no `coreKeywords` match -> `limited`.
2. Any `coreKeywords` match -> `core`.
3. No configured rule or no match -> `core`.

This intentionally fails open. Relevance rules only suppress narrow incidents when the configured signal is explicit.

### Scope views

`ProviderSnapshot` gains:

```ts
statusByScope?: {
  us: ProviderStatus;
  global: ProviderStatus;
}
```

`status` stays the U.S. scoped, core-impact status. Summary/current JSON may also include:

```ts
overallByScope?: {
  us: OverallReading;
  global: OverallReading;
}
```

The web uses `statusByScope[scope]` for the selected view. Uptime remains based on the default stored status until future history schema work adds per-scope rollups.

## Engine behavior

- Statuspage and Azure adapters tag incidents with relevance and derive per-scope statuses from incidents that are both core and in scope.
- AWS/GCP structured adapters derive `global` from all incidents and `us` from U.S.-relevant incidents; all are core unless a future provider config adds relevance.
- Probe providers are core in both scopes.
- Probe fallback escalations are core in both scopes.
- Current and summary files include the new optional scope fields.

## Dashboard behavior

Add one compact toolbar between the reading band and grid:

- Scope segmented control: `US` / `Global`.
- Stack mode segmented control: `All sources` / `My stack`.
- `Customize` opens a native dialog with provider checkboxes.

Rendering rules:

- The selected scope rewrites provider statuses from `statusByScope`.
- My stack mode filters the headline and grid to selected provider ids.
- If the query string contains `stack=...`, that view is applied and persisted.
- Controls are native buttons/checkboxes, keyboard reachable, with visible focus.

## Archive page

`/archive.html` loads `history/incidents.json` and renders:

- Active first, then resolved newest-first.
- Search by title/provider/region.
- Filter buttons: `All`, `Active`, `Resolved`.
- Provider, impact, relevance, regions, first seen, resolved date, and safe upstream link.

No pagination is needed for the current bounded cap of 200 resolved incidents plus ongoing ones.

## Public outputs

The engine writes:

- `/status/badge.svg` — small SVG badge with overall status/count.
- `/history/incidents.atom` — Atom feed of recent active/resolved incidents.

Both use short cache control. Text content is escaped, URLs remain HTTP(S), and the outputs are generated from validated internal data.

## Out of scope

- Telegram/Slack/webhook notifiers.
- Authenticated subscriptions.
- Per-scope uptime history and rollups.
- A database or server-side preferences.
- Full product-level customization beyond provider-level stack selection and core/limited relevance rules.
