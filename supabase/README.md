# Chat database (Supabase)

Projects:
- **Production:** "Chat-Practice" (`dtvnalpytbyonvnpoojw`). Trusts sign-in tokens from the production Clerk app only.
- **Staging:** "GroupThat-Staging". Trusts the dev Clerk app `upward-mayfly-16`. Used by Vercel Preview, local dev, and EAS `development`/`preview` builds.

## Migrations
- `migrations/20261205000000_baseline.sql` is the whole schema as production had it on 2026-12-05 (captured read-only). It already contains everything in `migrations/_archive/`, which is kept for history only. Don't re-apply it.
- New changes go in new timestamped files after the baseline. Apply them to **staging first**, check them, then to production (SQL editor or `apply_migration`).
- `_hold/` (repo root) holds the chat lockdown. It is rehearsed on staging before production.

## Building a new copy (for example a fresh staging project)
1. Create an empty Supabase project.
2. Apply `20261205000000_baseline.sql`, then any later migrations in order.
3. Authentication → Third-Party Auth: add the Clerk domain for that environment. In Clerk, turn on the Supabase integration (it adds the `role` claim).
4. Insert the two `private.app_settings` rows (`chat_webhook_url`, `chat_webhook_secret`) for that environment's backend. The secret is the same value as that backend's `CHAT_WEBHOOK_SECRET`; never commit it.
