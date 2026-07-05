# Plan: Barometer usefulness layer

Spec: [`../specs/2026-07-05-barometer-usefulness-layer.md`](../specs/2026-07-05-barometer-usefulness-layer.md).

TDD where the change has behavior; keep commits focused and do not stage unrelated `coding-standards.md`.

## 1. Core-impact + scoped data contract

- [x] Add incident relevance + component fields and `statusByScope`/`overallByScope` schemas in `packages/types`.
- [x] Add helpers for `incidentCountsForScope`, `statusForScope`, and scope-aware overall readings.
- [x] Extend provider config with relevance keyword rules.
- [x] Wire Statuspage/Azure relevance and scope-aware status derivation.
- [x] Wire AWS/GCP/probe/fallback `statusByScope`.
- [x] Extend tests across types and adapters.

## 2. Dashboard preferences

- [x] Add view preference module: parse query params, persist `localStorage`, update URL.
- [x] Add compact view controls: scope segmented buttons, stack mode, customize dialog.
- [x] Render headline/grid from selected scope + selected providers.
- [x] Mark limited/out-of-scope incidents as not counted in cards/dialogs.
- [x] Add web tests for query/local preference and rendering behavior.

## 3. Incident archive page

- [x] Add `archive.html` Vite input and `src/archive.ts`.
- [x] Add `render/archivePage.ts` with search + active/resolved filter.
- [x] Add footer navigation entry.
- [x] Add tests and smoke entry test.

## 4. Public outputs

- [x] Add store `writeText`.
- [x] Add `publicOutputs.ts` for badge SVG and Atom.
- [x] Write `/status/badge.svg` and `/history/incidents.atom` from `runOnce`.
- [x] Add tests for XML/SVG escaping and run writes.
- [x] Document public endpoints in README/About.

## 5. Verification and commit

- [x] `bun run test`
- [x] `bun run typecheck`
- [x] `bun run --filter '@barometer/web' build`
- [x] `bun run dryrun`
- [x] Render desktop/mobile screenshots for dashboard + archive.
- [ ] Commit only files in this feature slice.
