# Hosting openGym on Vercel (with Supabase Postgres)

openGym was built to be self-hosted with Docker, storing data as JSON files under
`./data`. Vercel is **serverless** — there's no persistent disk and no long-running
process — so this deployment target swaps that storage layer for a database and
adapts the two background mechanisms. **The Docker/self-host path is unchanged**
(`docker compose up` still works); this is an additional way to run openGym.

## Architecture on Vercel

```
  Browser ──HTTPS──▶  Vercel
                       ├─ static PWA         (frontend/dist, built by Vite)
                       ├─ /api/*  ──────────▶ one serverless function (api/[...path].js)
                       │                         └─▶ Supabase Postgres (via service_role)
                       └─ Vercel Cron ──────▶ GET /api/cron/reminders  (every minute)

  Exercise images/GIFs load from the jsdelivr CDN (no media server needed).
```

- **Same origin** — the app and `/api` are served from the same Vercel domain, which
  is what WebAuthn passkeys require.
- **Database** — all data that used to live in `./data` now lives in Supabase:
  `users`, `creds` (passkeys), `subs` (push), `invites`, `states` (the per-user JSON
  blob), plus `challenges` and `presence` (previously in-memory). See
  `supabase/migrations/` for the schema. Row-Level Security is enabled with no
  policies, so only the server (service_role key) can read or write.

### What changes vs. self-hosted

| Feature | Self-hosted | On Vercel |
|---|---|---|
| Data storage | JSON files in `./data` | Supabase Postgres |
| WebAuthn challenges | in-memory Map | `challenges` table (5-min TTL) |
| Live "training now" | in-memory Map | `presence` table (70s TTL) |
| Daily workout reminder | `setInterval` loop | Vercel Cron → `/api/cron/reminders` |
| Rest-timer **background** push | `setTimeout` | **not available** — see below |
| Secrets (session key, VAPID) | generated into `./data` | environment variables |

> **Rest-timer background push:** the alert that fires when the phone is locked
> mid-rest relied on a server-side timer that can't survive a serverless request
> ending. The on-screen rest timer is unaffected. To restore background alerts you'd
> add a delayed-message queue (e.g. Upstash QStash); it's intentionally left out here.

## One-time setup

The Supabase project and schema are already provisioned. What remains is entering
environment variables in Vercel (they can't be set through automation, and the
service-role key is a secret only you can retrieve) and pointing the production
deployment at this code.

### 1. Get the Supabase service-role key

Supabase dashboard → project **opengym** → **Project Settings → API** →
**Project API keys** → reveal and copy **`service_role`** (the *secret* one, not
`anon`).

### 2. Set environment variables in Vercel

Vercel → project → **Settings → Environment Variables**. Add each of these for
**Production** (and Preview, if you want branch previews to work). Values marked
*(generated)* are filled in for you below; `RP_ID`/`ORIGIN` use your Vercel domain.

| Variable | Value |
|---|---|
| `SUPABASE_URL` | `https://spigeocdayuhpzgitftg.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | *(paste the service_role key from step 1)* |
| `SESSION_SECRET` | *(generated — see the chat / your password manager)* |
| `VAPID_PUBLIC_KEY` | *(generated)* |
| `VAPID_PRIVATE_KEY` | *(generated)* |
| `VAPID_SUBJECT` | `mailto:you@example.com` (any contact URL) |
| `CRON_SECRET` | *(generated — protects the cron endpoint)* |
| `RP_ID` | your production host, e.g. `opengym.vercel.app` (hostname only, no `https://`) |
| `ORIGIN` | the full URL, e.g. `https://opengym.vercel.app` |
| `RP_NAME` | `openGym` |
| `ADMIN_UIDS` | *(optional)* comma-separated user ids that get the admin dashboard |
| `INVITE_ONLY` | *(optional)* `1` to require an invite code to sign up |

> `RP_ID` and `ORIGIN` must match the domain you actually open the app on. Passkeys
> are bound to `RP_ID`, so if you later add a custom domain, update both and
> re-register passkeys on the new domain.

### 3. Deploy

The repo is linked to Vercel, so a push to the production branch builds and deploys
automatically. Merge this branch into your production branch (or set this branch as
the production branch in **Settings → Git**) and Vercel will build:

- install root deps (API functions) + `cd frontend && npm install`
- `vite build` with the CDN image bases → `frontend/dist`
- deploy `api/[...path].js` as the serverless backend
- register the cron at `* * * * *`

### 4. Verify

- `https://<domain>/api/health` → `{"ok":true,"users":N}`
- Open the app, **Create profile**, register a passkey, log a workout, reload — the
  data comes back from Postgres.
- Supabase → **Table editor** → `users` / `states` shows the rows.

## Notes

- **Cron & plan:** the reminder cron runs every minute (`* * * * *`), which needs a
  Vercel **Pro** plan. On Hobby, change the schedule in `vercel.json` to something
  allowed (e.g. daily) — per-user reminder times won't be exact, but nothing else is
  affected.
- **Free tiers:** Supabase free projects pause after ~1 week of inactivity; open the
  dashboard or hit the app to resume. Vercel Hobby/Pro both run this fine.
- **Migrating existing self-hosted data** is possible (each `state-<uid>.json` → a
  `states` row, `db.json` → `users`/`creds`/`subs`/`invites`) but isn't automated
  here — ask if you want a one-shot import script.
