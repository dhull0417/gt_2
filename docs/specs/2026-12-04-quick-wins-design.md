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

### Dashboards (owner's decision 2026-12-04: Claude does these, as long as nothing changes Production settings, variables or behaviour)
1. **Atlas:** turn on the Free-cluster backup for `gt_2 / Cluster0` (daily snapshot, keeps 4).
2. **Vercel:** Settings → Billing → Spend Management: notification alerts only. No hard limit, because hitting it would pause Production.
3. **Google Cloud:** a billing budget with email alerts at 50/90/100%. No Places quota caps, because a cap would make location search fail in Production when it's hit.
4. **Resend:** stays on Free for now (owner's decision). Item 7's cap keeps the job under the 100/day limit.
5. **Vercel Production:** Claude reads `REVENUECAT_ENTITLEMENT` (owner allowed reading that one value) and reports whether it is exactly `groupthat_premium`. A wrong value is reported, not changed.

### Claude, in a `feature/quick-wins` PR into `staging`
6. **`.github/workflows/mobile-checks.yml`** (new). Runs on PRs and on pushes to `staging` that touch `mobile/**` or the workflow. Node 22, `yarn install --frozen-lockfile` (the app uses `yarn.lock`), then `npx tsc --noEmit` and `yarn test --ci`. `expo lint` runs too but doesn't fail the job at first (`continue-on-error`). Claude's call, because existing lint errors are unknown. Make it blocking once it's clean.
7. **Lifecycle email daily cap** (Claude's call). The lifecycle job sends up to 60 per run every 5 min, and Resend Free stops at 100/day for the whole account. Add `LIFECYCLE_EMAILS_DAILY_CAP` (default 80): a run sends at most `cap − emails logged in the last 24h`. Test first; it stays useful after a Resend upgrade.
8. **Hotfix lane:** `verify-pr-source.yml` allows `staging` or `hotfix/*` into `main`. `PIPELINE.md` gets the rule "after a hotfix merges, merge `main` back into `staging` the same day".
9. **Docs fixes:** `PIPELINE.md` "Known gaps" matches reality; `README.md` uses `yarn` for the app (it says `npm ci`, but there's no `package-lock.json` in `mobile/`).

## Done when
- Items 1–5 are done and checked by Claude.
- The PR's own CI run shows `Mobile checks` and `Backend tests` green, including the new cap test.
- The PR is merged into `staging`.

## Left to the builder
Exact workflow step names and the cache keys.
