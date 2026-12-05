# Environment split Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (the owner chose inline execution for this rollout). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staging and local dev run on their own Mongo, Clerk, Supabase and email allowlist, and a deploy that isn't production refuses to start when it's pointed at production data.

**Architecture:** A pure `assertSafeEnvironment(env)` check runs before any Mongo connection (server and scripts). `sendEmail` drops non-allowlisted recipients outside production. The chat database gets a baseline migration captured from production, which is used to build a new free Supabase project. Config moves in Vercel Preview, EAS, Clerk and cron-job.org follow, and only then is the code merged.

**Tech Stack:** Node 22 ESM, `node --test`, Mongoose, Supabase Postgres (MCP + dashboard), Clerk dashboard, Vercel (connector + dashboard), EAS, cron-job.org.

**Spec:** `docs/specs/2026-12-05-environment-split-design.md`

## Global Constraints
- No change to Production behaviour, Production env vars, the production database, or the "Chat-Practice" project, apart from schema **reads**. (Removing `upward-mayfly-16` from production Third-Party Auth was approved and is done, 2026-12-05.)
- Claude never types secret values. The owner pastes: `MONGO_URI` (with password), `CLERK_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CHAT_WEBHOOK_SECRET`, `RESEND_API_KEY`.
- Production markers: Mongo host `cluster0.fggyhnm.mongodb.net`; Supabase ref `dtvnalpytbyonvnpoojw`.
- Escape hatch: `ALLOW_PRODUCTION_DATA=yes`. It is never set in Vercel.
- The code PR is **not merged** until Task 9 is done.

## Review Focus
1. `VERCEL_ENV` unset (local) with a production `MONGO_URI` → must throw (local counts as not production). Test in Task 1.
2. A production URI with different letter case or extra query params is still detected. Test in Task 1.
3. `EMAIL_ALLOWLIST` with spaces or mixed case (`" Me@X.com ,you@y.com"`) matches `me@x.com`. Test in Task 2.
4. Outside production, a missing allowlist means nothing is sent (no "send to everyone" fallback). Test in Task 2.
5. The seed script run twice creates no duplicates, and it refuses to run against the production host even with the escape hatch set. Test in Task 3.

---

### Task 1: Startup guard
**Files:** Create `backend/src/config/guards.js`, `backend/src/config/guards.test.mjs`. Modify `backend/src/config/db.js` (call before `mongoose.connect`) and every script in `backend/src/scripts/` that connects to Mongo (call right after dotenv loads).

**Interfaces:** Produces `export const PRODUCTION_MONGO_HOST = "cluster0.fggyhnm.mongodb.net"`, `export const PRODUCTION_SUPABASE_REF = "dtvnalpytbyonvnpoojw"`, `export const isProductionDeploy(env) -> boolean` (`env.VERCEL_ENV === "production"`), and `export const assertSafeEnvironment(env = process.env) -> void` (throws `Error` whose message starts `Refusing to start:`).

- [ ] Write failing tests:
  - production + prod URIs → no throw
  - preview + prod Mongo → throws
  - unset `VERCEL_ENV` + prod Mongo → throws
  - unset + prod Mongo + `ALLOW_PRODUCTION_DATA=yes` → no throw
  - preview + prod `SUPABASE_URL` → throws
  - preview + staging URIs → no throw
  - an uppercase host `CLUSTER0.FGGYHNM.MONGODB.NET/?retryWrites=true` → throws
- [ ] Run `cd backend && npm test`. Expect the new tests to FAIL (module not found).
- [ ] Implement with a case-insensitive substring match on `MONGO_URI` and `SUPABASE_URL`.
- [ ] Wire it into `connectDB` and the scripts.
- [ ] Run the full suite. Expect PASS.
- [ ] Commit `feat(backend): refuse to start outside production when pointed at production data`.

### Task 2: Email allowlist
**Files:** Modify `backend/src/utils/email/resend.js`. Test `backend/src/utils/email/resend.test.mjs` (new).

**Interfaces:** Consumes `isProductionDeploy` (Task 1). Produces `export const parseAllowlist(raw) -> Set<string>` (trimmed, lowercased, empties dropped) and `export const isAllowedRecipient(to, env = process.env) -> boolean`. `sendEmail` returns `{ ok: false, permanent: true, error: "skipped: not on staging allowlist" }` without calling `fetch` when the recipient isn't allowed.

- [ ] Write failing tests:
  - production → any address is allowed
  - preview with allowlist `" Me@X.com ,you@y.com"` → `me@x.com` allowed, `other@z.com` not
  - preview with no allowlist → nothing allowed
  - `sendEmail` to a blocked address doesn't call `fetch` (stub `globalThis.fetch` and count calls)
- [ ] Run, expect FAIL.
- [ ] Implement.
- [ ] Run, expect PASS.
- [ ] Document `EMAIL_ALLOWLIST` in `backend/.env.example`.
- [ ] Commit `feat(email): only allowlisted recipients outside production`.

### Task 3: Staging seed script
**Files:** Create `backend/src/scripts/seedStaging.js` and a pure builder `backend/src/scripts/seedStaging.data.js`. Test `backend/src/scripts/seedStaging.test.mjs`.

**Interfaces:**
- `export const buildSeed({ ownerClerkId, now }) -> { users, groups, meetups, polls, messages }`. Fixed `_id`s are derived from constant hex strings; fake users have `clerkId` `seed_member_1..3`.
- `export const assertSeedTarget(env) -> void`. Throws if `MONGO_URI` contains the production host, **whether or not** `ALLOW_PRODUCTION_DATA` is set.
- CLI: `node src/scripts/seedStaging.js --owner <clerkId> [--premium on|off]`. It upserts by `_id` and sets `premium.active` on the owner's user from the flag.

- [ ] Write failing tests:
  - `buildSeed` twice with the same input gives deep-equal output
  - all `_id`s are unique
  - the owner owns both groups
  - 3 members, a series with future and past meetups, 1 poll
  - `assertSeedTarget` throws for the production host even with the escape hatch
  - `assertSeedTarget` passes for `groupthat-dev.0gm1bhl.mongodb.net`
- [ ] Run, expect FAIL.
- [ ] Implement the builder, then the CLI. It follows the model shapes in `backend/src/models/*`, upserts with `updateOne(..., { upsert: true })`, then syncs chat membership and messages to Supabase with the existing `utils/supabaseAdmin.js` helpers.
- [ ] Run, expect PASS.
- [ ] Commit `feat(scripts): idempotent staging seed with a premium switch`.

### Task 4: Chat database baseline
**Files:** Create `supabase/migrations/20261205000000_baseline.sql`. Move the five existing migrations to `supabase/migrations/_archive/` with `git mv`. Create `supabase/README.md` (what the baseline is and how to rebuild a project).

- [ ] Capture with **read-only** SQL against "Chat-Practice":
  - extensions
  - the `public` and `private` schemas, tables, columns, defaults and constraints
  - indexes
  - functions (`pg_get_functiondef`)
  - triggers
  - RLS enablement and `pg_policies`
  - grants to `anon` and `authenticated`
  - realtime publication tables
  - `storage.buckets` rows (config only) and storage policies

  No table data and no `private.app_settings` rows.
- [ ] Write the file in dependency order, then commit `chore(supabase): baseline schema captured from production`.
- [ ] Verification happens in Task 7 (apply to staging, then diff).

### Task 5: Build profiles and docs
**Files:** Modify `mobile/eas.json` (`testflight.extends` → `production`), `mobile/.env.example`, `backend/.env.example` (staging values documented, plus `ALLOW_PRODUCTION_DATA`), and `PIPELINE.md` (environment table, switching-installs note, the cron list for staging, and "use `testflight` for Play internal builds").

- [ ] Make the changes.
- [ ] Check `node -e "const j=require('./mobile/eas.json');console.log(j.build.testflight)"`. Expect it to show `extends: production`.
- [ ] Commit `chore: testflight builds use production; document the staging stack`.
- [ ] Push and open the PR into `staging` **as a draft**. Expect CI green.

### Task 6: Atlas `groupthat-dev` (dashboard)
- [ ] Resume the paused cluster.
- [ ] Database Access: create a user `staging_app` with readWrite on database `gt_2`. **The owner sets and keeps the password.**
- [ ] Network Access: match production's entries (read them from the `gt_2` project).
- [ ] Expect: the cluster is IDLE and the connection string is `mongodb+srv://staging_app:<pw>@groupthat-dev.0gm1bhl.mongodb.net/gt_2`.

### Task 7: Supabase "GroupThat-Staging"
- [ ] Create the project (free, `us-east-1`) with the Supabase connector.
- [ ] Apply the baseline (`apply_migration`).
- [ ] Re-run the Task 4 catalog queries on both projects and diff them. Expect no differences outside data.
- [ ] Third-Party Auth: add Clerk `upward-mayfly-16.clerk.accounts.dev`.
- [ ] Expect `list_tables` to show `messages`, `group_members` and `chat_timeouts` with RLS on, and the storage buckets present.

### Task 8: Clerk dev app `upward-mayfly-16`
- [ ] Match the production app's sign-in factors: email code, phone code, TOTP and backup codes as MFA. Leave Apple and Google off.
- [ ] Turn on the Supabase integration (the `role` claim).
- [ ] Check Clerk's docs for the dev test phone numbers and record the rule in `PIPELINE.md`.
- [ ] Expect: the Clerk dashboard shows these settings.

### Task 9: Config switch
- [ ] **Vercel Preview.** Claude sets the non-secret values with the connector: `CLERK_PUBLISHABLE_KEY` (pk_test), `SUPABASE_URL`, `CHAT_PUSH_MODE=webhook`, `EMAIL_ALLOWLIST`, `PUBLIC_BASE_URL`, `INVITE_BASE_URL`, and `PREMIUM_TEST_CLERK_IDS` emptied. Where a variable currently covers Production and Preview together, split it so the Production value is unchanged. The owner pastes the five secrets.
- [ ] **EAS** `development` and `preview`: `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_INVITE_BASE_URL`.
- [ ] **Staging Supabase** `private.app_settings`: the `chat_webhook_url` row points at the stable staging URL, and the owner pastes `chat_webhook_secret`.
- [ ] **cron-job.org** staging jobs: the reminder and auto-cancel every 15 minutes; regenerate, expire meetups, expire polls, cleanup and RSVP-open hourly. Use the same `CRON_SECRET` header as the production jobs (the owner copies it).
- [ ] Merge the PR into `staging`. Expect the staging deploy READY, and `/api/health` returning 200 on the stable staging URL.

### Task 10: First use and checks
- [ ] Make a new `development` build (or `preview`).
- [ ] The owner signs in by email code, then on a second device by phone code with a test number.
- [ ] Run `seedStaging.js --owner <id> --premium on`. Expect the seeded groups in the app.
- [ ] Chat: a message from one device gives exactly one push on the other.
- [ ] Check that a Preview deploy given the production `MONGO_URI` logs `Refusing to start:`, then revert that value.
- [ ] Production smoke test: `/api/health` 200, the owner's production install signs in and chat loads.
- [ ] Update `claude/dev-process-progress.md`.
