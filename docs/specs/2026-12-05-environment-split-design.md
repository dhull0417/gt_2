# Environment split: a separate staging stack (design)

Part 2 of 6 in the dev-process rollout (GroupThat project docs: `claude/dev-process-review-2026-12-02.md`, `claude/dev-process-progress.md`).

## Intent and why
Today local dev, staging (Vercel Preview) and production share one MongoDB database, one Clerk app, one Supabase project and one Resend account. So testing on staging can change real users' data, send them real pushes and emails, and run migrations against production. The owner wants testing that is organized and can't leak into the live app, so fewer issues reach users.

## Goals
- Staging and local dev use their own database, sign-in, chat and email. Nothing they do can reach a production user.
- A misconfiguration (a staging deploy given the production database or chat URL) fails loudly at startup instead of quietly writing to production.
- Staging is usable right after the switch: the owner can sign in by email code or phone code, and sees seeded groups, meetups and chat.
- The repo describes the full chat database (a baseline migration), so the staging chat project, and any future one, can be rebuilt from git.
- TestFlight builds, and Android internal-track builds, talk to production (the owner's decision), so the pre-release check runs against the same backend that Apple and Google review.

## Non-goals
- Sign in with Apple and Google sign-in on staging (a later follow-up; this round is email code + phone code only).
- App variants (a separate staging app icon). The owner switches between installs.
- Copying production data to staging.
- RevenueCat on staging: no webhook goes to staging. Premium on staging comes from `PREMIUM_TEST_CLERK_IDS`.
- The nightly production backup (a separate small PR).
- Branch protection, Sentry, the TypeScript conversion (later parts).

## Anti-goals
- Any change to Production behaviour, Production env vars, the production database, or the production Supabase project (schema reads only).
- Claude typing secret values (API keys, service-role keys, webhook secrets, connection strings with passwords) into any field. The owner pastes those.

## Constraints
- Free tiers only: Atlas `groupthat-dev` is a free cluster in its own project; a second free Supabase project is allowed (2 active); the Clerk dev app is free.
- A free Supabase project pauses after 7 idle days. Resuming it from the dashboard is acceptable.
- Resend's 100/day limit is shared by the whole account, so staging email volume must stay tiny.
- The production Supabase project is "Chat-Practice" (`dtvnalpytbyonvnpoojw`). It has no recorded migration history, and repo migrations start at `20261019000000`. The original tables, buckets, policies, triggers and settings exist only in that project.
- The production Mongo host is `cluster0.fggyhnm.mongodb.net`.
- Users are created in Mongo on first sign-in (`syncUser`). There is no Clerk webhook.

## Approaches considered
- **A. A full separate staging stack (picked by the owner).** Staging and local use `groupthat-dev`, Clerk `upward-mayfly-16`, a new Supabase project, and an email allowlist, plus startup guards. $0, and the only option where a staging mistake can't reach production.
- B. A separate database inside the production cluster. Less setup, but it shares the 512 MB limit and the throughput limits, and one typo in a database name hits production. Rejected.
- C. Split Mongo only. Doesn't work: staging groups would still write chat into the production Supabase project and sign in through the production Clerk app. Rejected.

## Decisions

### 1. Where each environment points
| | Local dev | Staging (Vercel Preview, EAS `development` + `preview`) | Production (Vercel Production, EAS `production` + `testflight`) |
|---|---|---|---|
| Mongo | `groupthat-dev` | `groupthat-dev` | `gt_2/Cluster0` (unchanged) |
| Clerk | `upward-mayfly-16` | `upward-mayfly-16` | `relaxing-flounder-31` (unchanged) |
| Supabase | new "GroupThat-Staging" | new "GroupThat-Staging" | "Chat-Practice" (unchanged) |
| Email | allowlist only | allowlist only | real (unchanged) |
| RevenueCat | test IDs only | test IDs only | real webhook (unchanged) |

Local dev shares the staging resources (Claude's call: one test dataset, no extra free tiers needed).

### 2. Startup guards (backend)
- `backend/src/config/guards.js` exports `assertSafeEnvironment(env)`. It returns nothing, and it throws when the deploy is not production but its config points at production:
  - Not production means `VERCEL_ENV !== "production"`. Locally `VERCEL_ENV` is unset, so local counts as not production.
  - The production markers are a `MONGO_URI` containing `cluster0.fggyhnm.mongodb.net`, and a `SUPABASE_URL` containing `dtvnalpytbyonvnpoojw`.
- Escape hatch for deliberate one-off scripts against production (such as `syncChatMembership.js`): `ALLOW_PRODUCTION_DATA=yes`. It is never set in Vercel Preview.
- Called once at startup, before `mongoose.connect`. Scripts that connect on their own call it too.
- Tests cover: production + prod URIs → ok; preview + prod URI → throws; local + prod URI → throws; local + prod URI + escape hatch → ok; preview + staging URIs → ok.

### 3. Email allowlist (backend)
- In `sendEmail` (`backend/src/utils/email/resend.js`): when `VERCEL_ENV !== "production"`, send only to addresses in `EMAIL_ALLOWLIST` (comma-separated, case-insensitive). Skip everything else and return a result that says "skipped: not on staging allowlist", without calling Resend.
- When the allowlist is empty outside production, nothing is sent. Production ignores the allowlist.
- Lifecycle emails stay off on Preview (`LIFECYCLE_EMAILS_ENABLED` unset), as today.

### 4. Supabase baseline and the staging project
- Capture production's current chat schema with read-only catalog queries and write it to `supabase/migrations/20261205000000_baseline.sql`. It covers:
  - the `public` and `private` schemas, tables, indexes, functions and triggers
  - RLS policies and grants
  - the realtime publication
  - extensions (`pg_net`)
  - storage buckets and their policies
  - **no data and no `private.app_settings` rows**
- Move the five existing migrations to `supabase/migrations/_archive/`, because the baseline already contains them (Claude's call: a fresh project then needs one file instead of a chain that can't start from empty). The held lockdown file in `_hold/` stays where it is. Staging is where it gets rehearsed later.
- Create the "GroupThat-Staging" project (free, `us-east-1`) and apply the baseline.
- Diff staging against production with the same catalog queries. Done when there are no differences in tables, columns, policies, functions, triggers, publication membership or buckets.
- Third-party auth: add the Clerk dev app as a provider in the staging project, and turn on Clerk's Supabase integration in the Clerk dev app (it adds the `role: authenticated` claim the policies rely on).
- Chat push webhook on staging: the `private.app_settings` rows point at the staging backend URL with a staging-only `CHAT_WEBHOOK_SECRET`, and `CHAT_PUSH_MODE=webhook` is set on Preview.

### 5. Clerk dev app (`upward-mayfly-16`)
- Turn on email code and phone code sign-in to match the production app's settings (the same factors and MFA options the app's screens use: email code, phone code, TOTP, backup codes).
- Phone testing uses Clerk's test numbers (+1 XXX-555-0100 to 0199, fixed code), so no real texts are sent. Check the exact rule in Clerk's docs while configuring.
- Apple and Google stay off for now.

### 6. Seed data
- `backend/src/scripts/seedStaging.js`: refuses to run unless `assertSafeEnvironment` passes **and** the Mongo host is not production. It is idempotent (it upserts by fixed IDs), so running it twice makes no duplicates.
- Premium on staging: the owner's ID is **not** put in `PREMIUM_TEST_CLERK_IDS`. Instead, `seedStaging.js --premium on|off` sets `premium.active` on the owner's staging user, so free and Premium screens can each be tested by flipping it, with no redeploy. Groups are Premium when their owner is (`utils/premium.js`), so both seed groups follow the flag. This is Claude's call; it replaces "one Premium, one not" below.
- Run it after the owner's first staging sign-in. It takes the owner's staging Clerk ID and creates:
  - three fake members (Clerk IDs `seed_*`, which never sign in)
  - two groups owned by the owner, one Premium, one not
  - a recurring series plus upcoming and past meetups with RSVPs
  - a poll
- It syncs chat membership to the staging Supabase project and posts a few seed messages there.
- Claude's call: fake members can't sign in, but they make lists, RSVPs and chats look real. Testing with two real accounts uses a second test phone number.

### 7. Configuration
- **Vercel Preview** gets staging values for: `MONGO_URI`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CHAT_WEBHOOK_SECRET`, `CHAT_PUSH_MODE=webhook`, `EMAIL_ALLOWLIST`, and `PUBLIC_BASE_URL` and `INVITE_BASE_URL` (both the stable staging URL). `PREMIUM_TEST_CLERK_IDS` is emptied on Preview.
  - Production-scope values are untouched.
  - Shared values whose scope currently covers both Production and Preview are split by adding a Preview-only value.
  - The owner pastes secret values. Claude sets non-secret values (URLs, flags, publishable keys) through the Vercel connector and lists what's left.
- **EAS:** the `development` and `preview` environments get the staging `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` and `EXPO_PUBLIC_INVITE_BASE_URL`. The RevenueCat keys stay as they are (sandbox purchases are fine).
- **`mobile/eas.json`:** `testflight` extends `production` (the store distribution, `production` environment and channel), not `preview`. Builds for the Play internal track use `testflight` too, not `preview` (Claude's call, following the owner's TestFlight decision; until now the internal track was fed `preview` AABs). `preview` and `development` builds are staging-only from now on.
- **Installed builds:** the owner's current preview, dev and TestFlight installs have production Clerk and Supabase settings baked in, and they stop working against staging once Preview switches. The owner is the only tester, so the fix is new builds (step 4), not a migration.
- **Local:** `backend/.env.example` and `mobile/.env.example` document the staging values and the two new variables (`EMAIL_ALLOWLIST`, `ALLOW_PRODUCTION_DATA`). The owner updates their own `.env` files.
- **cron-job.org:** checked on 2026-12-05. All 8 jobs call production (`gt-2-peach`) and stay untouched. New staging jobs against the stable staging URL (Claude's call, low volume to keep Vercel CPU down):
  - `cancel-under-minimum` and `notify-meetup-reminder` every 15 minutes, which is enough for the 30-minute "starting soon" window
  - `regenerate-meetups`, `expire-meetups`, `expire-polls`, `cleanup-meetups` and `notify-rsvp-open` hourly
  - no `send-lifecycle-emails`
- **Atlas `groupthat-dev`:** unpause it, give it a database user for staging, and set network access matching how production allows Vercel (the owner pastes the password into Vercel and their `.env`).
- **Docs:** `PIPELINE.md`'s environment table gets real per-environment columns, plus a "Switching between staging and production installs" note.

## Order of the work
Config comes before the guard is merged, because a guard merged while Preview still holds production values would stop every staging and branch preview from starting (Claude's call, from the builder check).
1. Code PR (guards, allowlist, seed script, baseline file and archive move, the `eas.json` change, docs) is opened and reviewed but **not merged yet**. Its own preview may fail its guard; CI is what counts.
2. Infra: unpause Atlas, create the Supabase staging project and apply the baseline, configure the Clerk dev app.
3. Config: Vercel Preview and EAS values, the staging `app_settings` rows, cron. Redeploy `staging`.
4. Merge the code PR into `staging`. Check that the staging deploy starts.
5. A new dev or preview build; the owner signs in by email and by phone; the seed script runs.

## Done when
- Guard and allowlist tests pass, and all backend and mobile suites pass in CI.
- The baseline-vs-production schema diff is empty.
- On a staging build, the owner can:
  - sign in by email code and by phone code (with a test number)
  - see the seeded groups
  - send a chat message and get exactly one push on another signed-in staging device
  - not reach any production group
- A Preview deploy given the production `MONGO_URI` fails at startup (checked once, then reverted).
- Production health, sign-in and chat still work: one check after the config changes.

## Production trust of the staging sign-in app
`PIPELINE.md` records that the production Supabase project still trusts **both** Clerk apps, including `upward-mayfly-16`. So a staging sign-in token is accepted by production chat, and a staging build, or anyone who signs up on the dev Clerk app, could reach production chat directly from the app. The backend guard can't catch that. Removing `upward-mayfly-16` from production's Third-Party Auth closes it; production apps only use `relaxing-flounder-31`. **This is a production setting, so it needs the owner's explicit yes** (pending).

No app-side guard in this round (Claude's call): once production stops trusting the dev app, a misconfigured staging build fails to sign in to production chat, which is the loud failure we want.

## Left to the builder
How the guard and allowlist code is structured internally; the catalog queries used to dump the schema; the seed content details; the exact Atlas network-access setup that matches production's.
