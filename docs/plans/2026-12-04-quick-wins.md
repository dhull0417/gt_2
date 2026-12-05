# Quick wins Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cap lifecycle email volume under Resend Free's limit, add the missing mobile CI, open a hotfix lane, and put cost alerts on every service that can bill.

**Architecture:** One pure helper in `lifecycle.js` turns an env-var cap and the last 24h of sends into a per-run budget; `processDueEmails` uses it in place of the fixed 60. CI is a new GitHub Actions workflow beside `backend-tests.yml`. Dashboard work is done in the owner's browser and connectors, read-only toward Production.

**Tech Stack:** Node 22, `node --test`, Mongoose, GitHub Actions, Expo/Jest/TypeScript (yarn), Vercel, Google Cloud Billing, MongoDB Atlas.

**Spec:** `docs/specs/2026-12-04-quick-wins-design.md`

## Global Constraints
- No change to Production env vars, settings or behaviour. Read-only toward Production except where the owner says yes to a specific step.
- No Vercel hard spend limit and no Places API quota cap (either could stop Production).
- Resend stays on Free.
- `LIFECYCLE_EMAILS_DAILY_CAP` default is `80`.
- All code goes through the `feature/quick-wins` PR into `staging`; nothing is pushed to `main`.

## Review Focus
1. `LIFECYCLE_EMAILS_DAILY_CAP` unset, empty, non-numeric or negative → default 80 (never "unlimited" and never NaN). Test in Task 1.
2. `LIFECYCLE_EMAILS_DAILY_CAP=0` → the job sends nothing (a deliberate pause). Test in Task 1.
3. 24h sends already above the cap → budget is 0, not negative. Test in Task 1.
4. Dry run reports the same budget as a real run, so `?dryRun=1` previews the cap. Test in Task 1.
5. A workflow that never triggers looks the same as one that passes. Check in Task 2 that the PR shows a `Mobile checks` run.

---

### Task 1: Lifecycle daily cap

**Files:**
- Modify: `backend/src/utils/email/lifecycle.js` (constants near line 20; `processDueEmails` from line 242)
- Modify: `backend/.env.example` (lifecycle section)
- Test: `backend/src/utils/email/lifecycle.test.mjs`

**Interfaces:**
- Produces: `export const DEFAULT_DAILY_CAP = 80`, `export const parseDailyCap(raw: string|undefined): number`, `export const runBudget(cap: number, sentLast24h: number, maxPerRun = MAX_SENDS_PER_RUN): number`. `processDueEmails` result gains `budget: number` and `sentLast24h: number`.

- [ ] **Step 1: Write the failing tests** in `lifecycle.test.mjs`

```js
test("daily cap parses the env var, defaulting to 80", () => {
  assert.equal(L.DEFAULT_DAILY_CAP, 80);
  assert.equal(L.parseDailyCap(undefined), 80);
  assert.equal(L.parseDailyCap(""), 80);
  assert.equal(L.parseDailyCap("abc"), 80);
  assert.equal(L.parseDailyCap("-5"), 80);
  assert.equal(L.parseDailyCap("0"), 0);
  assert.equal(L.parseDailyCap("250"), 250);
  assert.equal(L.parseDailyCap("12.7"), 12);
});

test("run budget never exceeds the per-run max or goes negative", () => {
  assert.equal(L.runBudget(80, 0), 60);
  assert.equal(L.runBudget(80, 30), 50);
  assert.equal(L.runBudget(80, 80), 0);
  assert.equal(L.runBudget(80, 95), 0);
  assert.equal(L.runBudget(0, 0), 0);
  assert.equal(L.runBudget(500, 0, 10), 10);
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd backend && npm test`
Expected: the two new tests fail (`L.parseDailyCap is not a function`).

- [ ] **Step 3: Implement** `DEFAULT_DAILY_CAP`, `parseDailyCap` (`Math.floor(Number(raw))`, falling back to 80 when not finite or `< 0`) and `runBudget` (`Math.max(0, Math.min(maxPerRun, cap - sentLast24h))`) in `lifecycle.js`.

- [ ] **Step 4: Use them in `processDueEmails`.** Before choosing candidates (for both real and dry runs): `sentLast24h = await EmailLog.countDocuments({ status: "sent", sentAt: { $gte: new Date(now - DAY) } })`, `budget = runBudget(parseDailyCap(process.env.LIFECYCLE_EMAILS_DAILY_CAP), sentLast24h)`. Replace `MAX_SENDS_PER_RUN` in the choose loop with `budget`. Add `budget` and `sentLast24h` to the stats object, so dry runs report them too.

- [ ] **Step 5: Document** `LIFECYCLE_EMAILS_DAILY_CAP=80` in `backend/.env.example` under the lifecycle switch, with a line saying Resend Free allows 100/day for the whole account and `0` pauses sending.

- [ ] **Step 6: Run, expect PASS**

Run: `cd backend && npm test`
Expected: all tests pass, including the 2 new ones.

- [ ] **Step 7: Commit** `feat(email): daily cap for lifecycle emails (default 80)`

### Task 2: Mobile CI

**Files:**
- Create: `.github/workflows/mobile-checks.yml`

**Interfaces:** none (CI only).

- [ ] **Step 1: Prove the commands pass locally first**

Run: `cd mobile && yarn install --frozen-lockfile && npx tsc --noEmit && yarn test --ci`
Expected: install succeeds, `tsc` prints nothing, jest reports all suites passed. If any fail on `staging` today, stop and report; don't weaken the check.

- [ ] **Step 2: Measure lint**

Run: `cd mobile && npx expo lint`
Expected: note the error count. It goes in the PR description.

- [ ] **Step 3: Write the workflow.** Name `Mobile checks`. Triggers: `pull_request` and `push` to `staging`, paths `mobile/**` and the workflow file (same shape as `backend-tests.yml`). One job on `ubuntu-latest`, `working-directory: mobile`, `actions/setup-node@v4` with `node-version: 22`, `cache: yarn`, `cache-dependency-path: mobile/yarn.lock`. Steps: `yarn install --frozen-lockfile`, `npx tsc --noEmit`, `yarn test --ci`, then `npx expo lint` with `continue-on-error: true`.

- [ ] **Step 4: Commit and push** `ci: add mobile type-check, tests and lint`

- [ ] **Step 5: Verify on GitHub.** Open the draft PR `feature/quick-wins` → `staging` and confirm a `Mobile checks` run appears and is green.

### Task 3: Hotfix lane and docs

**Files:**
- Modify: `.github/workflows/verify-pr-source.yml`
- Modify: `PIPELINE.md` (Branching workflow, Known gaps)
- Modify: `README.md` (Running it, Checks that CI also runs)

- [ ] **Step 1: Allow hotfixes.** The check passes when `head_ref` is `staging` or starts with `hotfix/`; the error message names both.

- [ ] **Step 2: Docs.**
  - `PIPELINE.md` Branching: add `hotfix/*` (branch off `main`, PR into `main`, then merge `main` into `staging` the same day).
  - `PIPELINE.md` Known gaps: mobile CI now exists (lint not blocking yet); backend has no lint.
  - `PIPELINE.md` scheduled jobs: note `LIFECYCLE_EMAILS_DAILY_CAP`.
  - `README.md`: the app uses `yarn install` / `yarn test`.

- [ ] **Step 3: Verify.** The PR's `Verify PR Source Branch` check is irrelevant here (the PR targets `staging`), so check by reading the shell logic: `staging` → pass, `hotfix/fix-x` → pass, `feature/x` → fail.

- [ ] **Step 4: Commit** `ci: allow hotfix/* into main; docs match CI`

### Task 4: Cost alerts and the entitlement check (dashboards)

**Files:** none. Results are recorded in the PR description.

- [ ] **Step 1: Vercel entitlement (read-only).** Read only the value of `REVENUECAT_ENTITLEMENT` (Production) through the Vercel connector. Expected: `groupthat_premium`. Report it; don't change it.
- [ ] **Step 2: Vercel spend alert.** Team → Settings → Billing → Spend Management: turn on notifications (for example at $20 over the included amount) with no "pause projects" action. Expected: the setting saved with pausing off.
- [ ] **Step 3: Google Cloud budget.** Billing → Budgets & alerts → a budget for the billing account linked to project `groupthat-eb006`, $10/month, email alerts at 50/90/100%. No API quota changes. Expected: the budget appears in the list.
- [ ] **Step 4: Atlas backup (only with the owner's yes, since it is a setting on the production cluster).** Cluster0 → Backup → enable Free-cluster snapshots. Expected: the Backup tab shows snapshots scheduled.
- [ ] **Step 5: Write the results** into the PR description: entitlement value, Vercel alert threshold, GCP budget, Atlas backup status.

### Task 5: Finish

- [ ] **Step 1:** Full suites: `cd backend && npm test`; `cd mobile && npx tsc --noEmit && yarn test --ci`. Expected: all pass.
- [ ] **Step 2:** Mark the PR ready for review; the owner merges into `staging`.
- [ ] **Step 3:** Update `claude/todo.md` and `claude/dev-process-review-2026-12-02.md` in the GroupThat project: part 1 done.
