# GroupThat Dev/Staging/Production Pipeline

## Current environment matrix

Staging and local dev have their **own** database, sign-in, chat and email
rules (since December 2026). Nothing they do can reach a production user.

| | Local dev | Staging (`staging` branch) | Production (`main` branch) |
|---|---|---|---|
| Mongo | `groupthat-dev` cluster, db `gt_2` | same as local | `Cluster0`, db `gt_2` |
| Clerk | dev app `upward-mayfly-16` (email + phone code) | same as local | production app (`clerk.groupthatapp.com`) |
| Supabase | "GroupThat-Staging" (`szrfvosflkhjptyamlbm`) | same as local | "Chat-Practice" (`dtvnalpytbyonvnpoojw`) |
| Email | only `EMAIL_ALLOWLIST` addresses | same as local | real |
| Premium | `seedStaging.js --premium on|off` | same as local | RevenueCat |
| Backend | your machine, `npm run dev` | Vercel Preview Deployment | Vercel Production Deployment |
| Backend URL | `http://<lan-ip>:5001` | `gt-2-git-staging-dallins-projects-b0f73770.vercel.app` (stable) | `gt-2-peach.vercel.app` |
| Mobile build profile | `development` / `simulator` | `preview` / `emulator` | `testflight` (TestFlight + Play internal), `production` |
| OTA channel | `development` | `preview` | `production` |

- **Guard:** outside Vercel Production the backend refuses to start if
  `MONGO_URI` or `SUPABASE_URL` point at production (`src/config/guards.js`).
  For a deliberate one-off script against production from your laptop, set
  `ALLOW_PRODUCTION_DATA=yes` for that run only. Never set it in Vercel.
- **Production chat trusts only the production Clerk app** (the dev app was
  removed from its Third-Party Auth on 2026-12-05), so a staging build can't
  read or write production chat.
- **Switching installs:** a `development`/`preview` build only works with
  staging accounts; your store or TestFlight build only works with your real
  account. Keep both installed if you like; they're separate apps only in data.
- **Test data:** sign in to a staging build, then from `backend/` run
  `node src/scripts/seedStaging.js --owner <your staging Clerk id> [--premium on|off]`.
  It's safe to re-run. On staging, Clerk test mode is on: phone numbers
  +1 (any area code) 555-0100 to 555-0199 and email addresses containing
  `+clerk_test` (e.g. `you+clerk_test@gmail.com`) get no real text or email and
  verify with the code **424242**. Use a real email if you want to see the email.
- **Staging cron jobs** (cron-job.org, against the stable staging URL):
  reminder + auto-cancel every 15 minutes; regenerate, expire meetups, expire
  polls, cleanup and RSVP-open hourly; no lifecycle emails.

## Environment variables

- `backend/.env.example` and `mobile/.env.example` document every variable
  name each app expects. Copy to `backend/.env` / `mobile/.env.local`
  (both gitignored) and fill in real values. Local dev uses the staging values.
- Vercel: Production and Preview scopes hold **different** values for Mongo,
  Clerk, Supabase, `CHAT_WEBHOOK_SECRET`, `EMAIL_ALLOWLIST`,
  `PUBLIC_BASE_URL`/`INVITE_BASE_URL` and `PREMIUM_TEST_CLERK_IDS`.
- EAS Environment Variables: one set per `development` / `preview` /
  `production` environment, referenced by each profile's `"environment"`
  field in `mobile/eas.json`. `development` and `preview` hold staging values.
  Pull locally with `eas env:pull --environment development`.
- **Secret values (keys, passwords, webhook secrets) are entered by the owner
  only.** An assistant may set non-secret values (URLs, flags, publishable
  keys) with the owner's approval.

## Branching workflow

- `main` — production. Protected: no direct pushes, only via a merged pull
  request, and that PR's source branch must be `staging` or `hotfix/*` (enforced by
  `.github/workflows/verify-pr-source.yml` plus a required status check in
  branch protection). Repo admins can still bypass this in a genuine
  emergency — that bypass is deliberately left enabled, not a gap to close.
- `staging` — long-lived integration branch. Every push here redeploys the
  stable Vercel Preview URL. This is the default place to test a change
  before it goes anywhere near `main`.
- `feature/*` — short-lived, branch off `staging`, merge back into `staging`
  when ready.
- `hotfix/*` — for an urgent production fix only. Branch off `main`, PR into
  `main` (the source-branch check allows `staging` and `hotfix/*`), then merge
  `main` back into `staging` the same day so the fix isn't lost or undone by
  the next release.

## Making a schema change

Migrations live in `backend/src/migrations/`, managed with `migrate-mongo`:

- `npm run migrate:status` — see what's pending
- `npm run migrate:create <name>` — scaffold a new migration
- `npm run migrate:up` / `npm run migrate:down` — apply / roll back

Because dev, staging, and production all point at the same database right
now, there's no isolated copy to test a migration against first — run these
carefully, and prefer the review discipline below over relying on a safety
net that doesn't currently exist:

- New fields must be optional/defaulted, or backfilled via a migration
  before any code that depends on them ships.
- Never remove or rename a field in the same deploy that stops reading the
  old one — do it in two phases: add + backfill first, remove only in a
  later deploy once nothing reads the old field.
- `connectDB()` (`backend/src/config/db.js`) logs a warning on startup if
  there are pending migrations — don't ignore it.

## Release gate

Before submitting a `production`-profile build to the App Store or Play
Store, it must first pass through:

- **TestFlight** (iOS)
- **Play Console Internal Testing track** (Android)

These are the only environments that run Apple's/Google's actual build
processing (code signing, Hermes, R8/ProGuard) — the thing that actually
causes "works in preview, breaks in the submitted build" issues. A build
that hasn't passed through these first should not go to public review.

## Scheduled jobs (cron-job.org)

All background work is driven by cron-job.org calling the backend. Every job is
`POST https://<backend-host>/api/jobs/<name>` with the header
`Authorization: Bearer <CRON_SECRET>` (same value as `CRON_SECRET` in Vercel).
A job answers 401 on a wrong secret and 500 if `CRON_SECRET` isn't configured.
Production host is `gt-2-peach.vercel.app`. Create the same jobs against the
staging URL only if you want the staging deployment to run them.

Suggested intervals, taken from each handler's own comments (these are
recommendations, not a record of what is currently configured):

| Job | Endpoint | Suggested interval | Why |
|---|---|---|---|
| Open RSVPs / priority-group announcements | `notify-rsvp-open` | every 1 min | RSVP open times should land on time |
| Minimum-headcount auto-cancel (Premium) | `cancel-under-minimum` | every 1 min | runs right after an RSVP deadline |
| "Starting soon" push | `notify-meetup-reminder` | every 1-5 min | fires 30 min before start |
| Staged "you haven't RSVP'd" reminders | `notify-rsvp-reminder-stages` | every 5-15 min | stages are hours apart |
| Generate upcoming meetups | `regenerate-meetups` | every 5-15 min | idle runs are cheap; only due groups load |
| Expire polls | `expire-polls` | every 5 min | notifies the winning option |
| Lifecycle emails (Resend) | `send-lifecycle-emails` | every 5 min | sends at most 60 per run, inside each user's 9am-7pm window; add `?dryRun=1` to preview without sending |
| Expire past meetups | `expire-meetups` | every 5-10 min | meetups expire 1 hr after start |
| Clean up old meetups | `cleanup-meetups` | once a day | deletes meetups expired > 10 days |

`send-lifecycle-emails` does nothing until `LIFECYCLE_EMAILS_ENABLED=true`.
It sends at most `LIFECYCLE_EMAILS_DAILY_CAP` emails per rolling 24 hours
(default 80; Resend Free stops all sending at 100/day for the account; `0` pauses it).
Because Mongo is shared across environments, do not point two environments'
cron jobs at the same work: each job should have exactly one caller.

## Known gaps (flagged, not fixed)

- CI: backend unit tests (`.github/workflows/backend-tests.yml`) and mobile
  type-check + jest (`.github/workflows/mobile-checks.yml`). There is no lint
  in either app yet (ESLint isn't installed in `mobile/`, so `expo lint`
  can't run). Some mobile tests leave timers open; CI uses `--forceExit`.
  Both test workflows use `paths:` filters, so don't make them required status
  checks in branch protection: PRs that don't touch that folder would wait forever. The backend
  tests stub the database, so none of them exercise real Mongo queries.
- The `/join/:token` group-invite landing page
  (`backend/src/server.js`) is hardcoded to the production domain and
  Android bundle ID/package name — deep-link testing against staging will
  always point users at the real store listings.
