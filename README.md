# Aura Run — Next.js + Postgres + OpenFreeMap

A phone-first, Share Aura-inspired running tracker built with **Next.js (App Router, TypeScript, Tailwind CSS)**, **Next.js API routes + Neon Postgres**, and **OpenFreeMap** via **MapLibre GL JS**.

## Mobile-First Features Implemented
- **Installable PWA Shell**: `manifest.webmanifest`, custom `icon.svg`, `viewportFit: cover`, iOS/Android safe-area insets (`env(safe-area-inset-top/bottom)`), and `overscroll-none` touch handling.
- **Share Aura Dark OLED Login (`/login`)**:
  - 16px (`text-base`) inputs to prevent iOS Safari auto-zoom, mobile email/password keyboard hints, and 48px+ touch targets.
  - Real JWT (HS256) + `scrypt` authentication backed by Next.js API routes (`POST /api/auth/login`, `POST /api/auth/register`, `GET /api/auth/me`). **Forgot password?** emails a link that works once, for an hour (`POST /api/auth/reset`). A new password signs out all other devices.
  - One-click **Quick Demo Runner** (`runner@shareaura.app` / `aura1234`), for local development only. It can't sign in on a production build.
- **Welcome screens (`/welcome`)**: after sign-up they ask for a name, gender, picture, activities, permissions and profile privacy, all saved at once (`PUT /api/auth/me`). Each answer can be changed later under **Settings**.
  - Public: others see the name on the leaderboard. Private (the default): others see "Private runner". Routes, pictures, genders and phone numbers are never shown to other runners.
  - Pictures are cut to 256x256 on the phone and kept in the database.
  - **Settings -> Delete account** deletes the profile, runs and tiles after asking for the password (`DELETE /api/auth/me`). What the app stores and shares is explained on `/privacy`; keep that page true when you change what is stored.
  - The phone number screen only appears once text messages are set up (see Deploy).
- **OpenFreeMap Phone Tracking Tab (`/track`)**:
  - Full-bleed MapLibre GL JS map using OpenFreeMap vector styles (`dark`, `fiord`, `liberty`, `positron`) with a thumb-friendly bottom-sheet style picker.
  - Live GPS, with Screen Wake Lock (`navigator.wakeLock`) keeping the phone display awake during a run. Browsers stop GPS when the screen is locked or the app is in the background, so keep it open while running.
  - Run screen with a compass, a light cone for the direction you face, time, pace and distance, and large **Pause / Resume / Finish** buttons (pause first, then finish), persistent run saving (`POST /api/runs`, `GET /api/runs`, at most 50 new runs a day per account), Recent Runs bottom drawer, and post-run Share Aura summary modal.

## Features
- Live GPS run tracking on an OpenFreeMap / MapLibre map, built for phones.
- **Territory**: the map is a grid of ~40 m tiles. Runs claim tiles along the route, closing a loop anywhere in the run claims the inside, and crossing other runners steals their tiles. Tiles within about 200 m of the start and finish are never claimed, so the map doesn't show where someone lives. Runs averaging over 25 km/h, overlapping another run by the same person or dated before the account existed are saved but claim nothing. Leaderboard in the **Zones** tab.
- **Share templates**: 89 story-card templates (1080x1920) built from your run, with backgrounds, photo filters and fonts.

## Project layout
One Next.js app, one folder:
- `src/app` pages and UI, `src/components`, `src/lib` (client helpers and the template engine)
- `src/app/api/*` and `src/server/*` the API (auth, runs, territory) running as Next.js route handlers on Postgres

## Run locally
1. Create a free Postgres database at [neon.tech](https://neon.tech) and copy its connection string.
2. Create `.env.local` (see `.env.example`):
   ```
   DATABASE_URL=postgresql://...
   AUTH_SECRET=<random string, optional on your own computer>
   ```
3. Install and start:
   ```powershell
   npm install
   npm run dev
   ```
   Tables are created automatically on the first request, together with a demo runner (`runner@shareaura.app` / `aura1234`).

### Tests
`npm test` runs everything, including the API on a throwaway database in memory. It never touches a real one. Needs Node 22.18 or newer.

### Testing GPS on a phone
Browsers only allow location on **HTTPS** (or `localhost`). Options: `npm run dev:https` (self-signed certificate, accept the warning on the phone), an HTTPS tunnel such as Cloudflare Tunnel, or deploy to Vercel.

## Deploy to Vercel
1. Push this repo to GitHub.
2. In Vercel: **Add New Project**, import the repo and leave **Root Directory** empty (the app is at the repo root).
3. Add the database: **Storage -> Create -> Neon**, region **Singapore**, and connect it to the project (this sets `DATABASE_URL`). `vercel.json` runs the server in Singapore too. Keep the two in the same region, or every request gets slow.
4. Add an environment variable `AUTH_SECRET` with a long random value (at least 32 characters, the app refuses shorter ones). `.env.example` shows how to make one. Changing it later signs everybody out.
5. Limit password guessing: **Firewall -> Add rule**, if the path equals `/api/auth/login` **or** `/api/auth/register` **or** `/api/auth/reset`, then **Rate limit** to 20 requests per 60 seconds per IP. The free plan includes one such rule.
6. Check the name and contact email at the top of `src/app/privacy/page.tsx`, and have someone check the text. It is a draft, not legal advice.
7. Deploy, then open `/api/health`. It must say `"ok":true`, `"db":true` and `"authSecret":true`. The tables are created on the first sign-up.
8. For **Forgot password?**: make a Gmail address for the app, turn on 2-step verification, create an [app password](https://myaccount.google.com/apppasswords), and add `MAIL_USER` (the address) and `MAIL_PASSWORD` (the app password). Redeploy, then ask for a link once to see that it arrives. The links lead to the project's production domain. Gmail allows about 500 emails a day.
9. Optional, to verify phone numbers: create a Verify service at [twilio.com](https://www.twilio.com/docs/verify) (every text costs money) and add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_VERIFY_SERVICE_SID`. Allow only the countries you need in Twilio's geo permissions. First limit the total number of texts a day (so far only each account is limited), and add the phone number and Twilio to the privacy page.
10. On a phone: create an account, do a short run outside, and check that it is still there after closing and reopening the app.

### Deleting an account for someone

The privacy page promises this to parents who write to the contact address. First make sure the request is real, for example by writing to the account's own email address. Then run this in Neon's SQL Editor, with that address (in lower case). It can't be undone.

```sql
with gone as (select id from users where email = 'their@email.example'),
     tiles as (delete from territory_cells where owner_id in (select id from gone)),
     their_runs as (delete from runs where user_id in (select id from gone))
delete from users where id in (select id from gone);
```
