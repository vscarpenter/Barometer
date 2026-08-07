# Resuming From Here (2026-08-07, v1.3.0 build)

## v1.3.0 done (committed on claude/app-review-feature-ideas-ju8q9w, PR pending)
- Providers 11 → 17: Akamai, Datadog (US1), Netlify, Twilio, Zoom (Statuspage one-liners)
  + Slack bespoke adapter (Status API v2.0.0; notices informational-only). healthProbe on
  every non-probe provider (the Statuspage-concentration fix; Azure got management.azure.com).
- Five capabilities from the app review, all TDD:
  1. Storm front — types/storm.ts (threshold 3), debounced storm-front/storm-clear alerts,
     history/storms.json, reading-band strip. Per-provider alerts NOT suppressed.
  2. Climatology — history/archive/YYYY-MM.json + index.json (permanent tier; months freeze
     on days 1-2 of the next month), report-card table on /archive.html.
  3. Alert channels — generic webhook (HMAC option) + Slack + Discord notifiers; per-provider
     Atom feeds (every run, guaranteed present); Telegram '/subscribe aws cloudflare' filters
     (storm notices bypass filters); subscribe page documents it.
  4. Pressure trends — probe latencyMs → recent.json 'l' map → latency line on DNS tiles
     (single-vantage-point honesty note).
  5. Embeds — status/badge/<id>.svg + shield.json + shield/<id>.json (write-on-change);
     /embed.html iframe strip (?theme=light|dark|auto) + CloudFront embed headers policy
     (no frame-ancestors/XFO on that one path); deploy.sh uploads/invalidates it.
- Infra: 4 webhook tfvars wired through root → engine env (empty stays out of env).
  fmt-clean; **terraform validate NOT run** (sandbox blocks registry) — run locally.
- Docs: README/SPEC/CLAUDE/AGENTS/example.tfvars updated; web bumped to v1.3.0.

## Before deploy (Vinny's shell)
- `bun run dryrun` — live-verify the six new feeds (sandbox blocked their domains;
  only Datadog was verified live). Watch slack/akamai/zoom parse output.
- `terraform -chdir=infra validate` then `scripts/deploy.sh -var-file=terraform.tfvars`
  (CloudFront embed behavior + headers policy is an infra change; engine + web both changed).

## Watch items
- 17-provider worst-case headline: if the dial reads below Fair too often, build the
  provider-tier knob (see CLAUDE.md future work).
- Storm threshold 3 is a constant (STORM_FRONT_THRESHOLD) — tune after observing.

# Previous sessions
# Resuming From Here (2026-08-06, round 2)

## Round 2 done (committed to main, NOT pushed, NOT yet deployed)
- v1.2.0: Almanac calendar atop /archive.html (e553b03 + month-label fix) and
  ambient presence — live tab title + canvas favicon (5894af2). 434 tests.
- Visual pass verified: calendar field + months (incl. mid-week April fix),
  favicon drawn correctly (needle swung, badge punched out), tab title live.
- Deploy when ready: scripts/deploy.sh, or ask for the web-only aws sync.

# Round 1 (2026-08-05, deployed)

## Done (this session, all committed to main, NOT pushed)
- Dual-agent design critique of packages/web → 31/40; snapshot at
  `.impeccable/critique/2026-08-06T03-03-22Z__packages-web.md`.
- v1.1.0 fix pack + barograph, 8 commits (de5f2d7..dd7707f), 415 tests green:
  1. AA-true light status hues + no opacity de-emphasis + 0.72rem micro-text floor
     (guarded by `packages/web/test/contrast.test.ts`); DESIGN.md + design.json synced.
  2. Drill-down coherence line (degraded/unknown with no posted incident) + uptime
     rule note linking About.
  3. Toggletip primitive replacing title-only hints (scope chip, dialog tags);
     archive count live region; theme-toggle label-in-name.
  4. Plain language: day-tier/absolute durations, impact/status phrase maps,
     "counted in reading" archive label, Global-view scope note.
  5. Barograph: 48h overall-reading strip under the headline (slider semantics,
     episode summary, US-reading disclosure).

## Next
- ~~Deploy~~ DONE 2026-08-06: web assets deployed via aws s3 sync + CloudFront
  invalidation (I4NHEB4W7SG2OVWRGI1F12WPUL, completed). Live verified: index
  references main-QPPj1ztg.js; footer chunk carries v1.1.0; CSS has the new AA
  hue #137851 (old #15885c gone); barograph markers present. Stale-bundle P0
  cleared.
- **Lambda NOT redeployed** (web-only sync): engine commit `0d468f5` (Telegram
  hardening) still needs `scripts/deploy.sh -var-file=terraform.tfvars` from
  Vinny's own shell whenever convenient — terraform hangs under agent sandbox.
- Commits still un-pushed (8 ahead of origin/main); push when ready.
- Optional: re-run `/impeccable critique` to measure the score change; check
  mobile rendering on a real phone.

## Known deferred (from the review, intentionally out of approved scope)
- Provider tiles: status pill wraps to a 2nd row for long names (two head layouts).
- Tile focus ring is status-colored `var(--c)`; DESIGN.md commits cyan.
- `provider.sourceUrl` still unused (Idea 4: deep links + vendor escape hatches).
- Archive search/filter and Problems-only not URL-addressable.
- No `<noscript>` fallback; control pills ~26-30px tall (touch targets).
- Engine-side: per-scope uptime (Global tile status vs US-measured uptime).
- Ideas not built: Almanac archive calendar, ambient favicon/title/PWA.

## Assumptions
- Barograph is honest about being US-scoped (samples carry top-level statuses);
  per-scope history would need engine changes.
- Mobile verified from CSS math only — `resize_window` silently no-ops on this
  macOS Chrome; check phone rendering after deploy.
