# Quick wins: cost guards and CI gaps (design, small change)

Part 1 of 6 from `claude/dev-process-review-2026-12-02.md` (GroupThat project). The order agreed on 2026-12-04: quick wins → environment split (approach A) → branch protection and tags → testing → Sentry → TypeScript.

## Intent
Close the risks that could cost money or silently break things this month, and make CI match what `PIPELINE.md` claims, before the larger environment split.

## Goals
- No free-tier service can surprise us: every one that can bill or stop working has an alert or a cap.
- Every PR that touches `mobile/` is type-checked and tested in CI.
- A production fix can reach `main` without dragging along everything on `staging`.

## Non-goals
- The environment split, branch protection on `staging`, new tests, lint for `backend/` (comes with the TypeScript work).

## Anti-goals
- Any change to Production behaviour, Production env vars, or the live database.

## Approaches
One sensible way: dashboard settings by the owner, plus small CI/workflow edits by Claude. The alternative of moving everything to paid plans now was dropped: it costs money before it's needed and doesn't fix the CI gaps.

## The work

### Owner, in dashboards (Claude gives click paths and checks the result where a connector can)
1. **Atlas:** turn on the Free-cluster backup for `gt_2 / Cluster0` (daily snapshot, keeps 4).
2. **Vercel:** Settings → Billing → Spend Management: set an alert (and a hard limit if you want one).
3. **Google Cloud:** a billing budget with alerts at 50/90/100%, and quota caps on the Places API.
4. **Resend:** decide on Pro before `LIFECYCLE_EMAILS_ENABLED=true` goes on in Production (see item 7).
5. **Vercel Production:** confirm `REVENUECAT_ENTITLEMENT` is exactly `groupthat_premium` (audit 2026-12-03, #1). You read it, or tell Claude it may read that one value.

### Claude, in a `feature/quick-wins` PR into `staging`
6. **`.github/workflows/mobile-checks.yml`** (new). Runs on PRs and on pushes to `staging` that touch `mobile/**` or the workflow. Node 22, `yarn install --frozen-lockfile` (the app uses `yarn.lock`), then `npx tsc --noEmit` and `yarn test --ci`. `expo lint` runs too but doesn't fail the job at first (`continue-on-error`). Claude's call, because existing lint errors are unknown. Make it blocking once it's clean.
7. **Lifecycle email daily cap** (Claude's call). The lifecycle job sends up to 60 per run every 5 min, and Resend Free stops at 100/day for the whole account. Add `LIFECYCLE_EMAILS_DAILY_CAP` (default 80): a run sends at most `cap − emails logged in the last 24h`. Test first; it stays useful after a Resend upgrade.
8. **Hotfix lane:** `verify-pr-source.yml` allows `staging` or `hotfix/*` into `main`. `PIPELINE.md` gets the rule "after a hotfix merges, merge `main` back into `staging` the same day".
9. **Docs fixes:** `PIPELINE.md` "Known gaps" matches reality; `README.md` uses `yarn` for the app (it says `npm ci`, but there's no `package-lock.json` in `mobile/`).

## Done when
- Items 1–5 are confirmed by the owner (Atlas via the connector where possible).
- The PR's own CI run shows `Mobile checks` and `Backend tests` green, including the new cap test.
- The PR is merged into `staging`.

## Left to the builder
Exact workflow step names and the cache keys.
