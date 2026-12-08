<p align="center"><img src="app/public/icons/icon.svg" alt="A/R icon" width="96" height="96"></p>

<h1 align="center">Andata e Ritorno (A/R)</h1>

<p align="center"><em><a href="README.it.md">Leggi in italiano</a></em> · <a href="https://ar.gxware.org">ar.gxware.org</a> · <a href="https://app.ar.gxware.org">app.ar.gxware.org</a></p>

A small app (web, Android and iPhone) to keep track of kids' clothes between **home** and **school** (nursery, kindergarten…).
Take a photo of each item once; from then on every item is either *a scuola* or *a casa* and moves with a tap — no more copying photos between notes to remember what is where.

**Use it:** the [Android app](https://ar.gxware.org/en/android/) (APK from GitHub Releases, updates itself), the [iPhone app](https://ar.gxware.org/en/ios/) (App Store, coming soon) or the web app at <https://app.ar.gxware.org>, added to the home screen. Product page and guide: <https://ar.gxware.org>. The UI is available in Italian and English (automatic, with a switch in the menu).

## Features

- **Your own tabs**: one per child or per school (e.g. "Nido", "Materna"); add, rename, reorder or delete them.
- **Two places only**, school and home: tap items to select them (or tap a section's counter to select all), then move them in one go.
- **Photos** from the camera, the gallery or the clipboard, resized to 1600 px; full-screen viewer with pinch-to-zoom.
- **Rotate photos** with a single button; the rotation is saved when you confirm.
- **Edit** an item's description, tab, category or photo.
- **Categories**: optionally give each item one category (defaults: Bodysuits, Tops, Trousers, Dresses, Sweatshirts & jackets, Pyjamas, Underwear, Socks, Accessories); defaults are offered on request and can be edited. Filter with tags (OR logic, "All ✕" clears them).
- **Italian and English**, chosen automatically, switchable from the menu.
- **Accessible**: keyboard navigation, screen reader labels and good contrast.
- **iPhone support** and a readable navigation bar on Android.
- **Backup / restore** as a single `.zip` file (photos included, with integrity checks). Every backup is read back and verified before it is saved. Importing merges by item, so restoring the same backup twice creates no duplicates.
- **Works offline**: native apps for Android and iPhone, or the web app installed from the browser (PWA).
- Light, dark or automatic theme.
- **App menu**: in the web app, an *Install app* button (native prompt where the browser offers it, steps otherwise), *How to uninstall* instructions, and *Delete all data* (two steps, with an optional backup first and a typed confirmation). The native apps leave uninstalling to the system.
- **Family sharing** (optional, paid): keep the same wardrobe in sync on three phones (more with extra seats), end-to-end encrypted (see Privacy). Without it your data never reaches a server (only an anonymous weekly count, which you can turn off).
- Security headers on the served app.

## Installing

- **Android:** download `AR.apk` from the [latest release](https://github.com/gioxx/andata-ritorno/releases/latest) (steps and reasons on <https://ar.gxware.org/en/android/>). The app checks GitHub Releases and installs newer builds itself; every APK is signed with the same key (certificate SHA-256 on that page). It is not on Google Play.
- **iPhone:** the App Store app is in testing. Meanwhile open <https://app.ar.gxware.org> in Safari, tap **Share → Add to Home Screen**. Install it: if you only use it in a Safari tab, Safari may delete the site's data after about 7 days without use.
- **Web:** <https://app.ar.gxware.org> in any recent browser, installable from the browser menu.

The native apps and the web app keep separate data: move it with a backup, or join the family from the app. Export backups regularly anyway.

## Privacy

**Free use:** everything stays on your device, in the browser's storage (IndexedDB). There is no account and your data is never sent to a server: the site only serves the app's static files. The one exception is an **anonymous usage count**, on by default and off with one tap (Menu → Anonymous statistics): at most once a week the app sends its version, two numbers in broad ranges (items, items moved in the last week) and where it runs (web, Android, iPhone), with no identifier; the server only adds one to weekly counters. Nothing is sent before the app has shown a one-time notice. The flip side is that **backups are your responsibility** — the app reminds you when there are changes you haven't exported yet.

**Family sharing** (optional): items, tabs, categories, photos and names are encrypted on the phone (AES-GCM) with a key that never leaves the family's devices, then stored on Cloudflare (D1 and R2). The server cannot read them; it sees only random ids, sizes, photo upload times, the device count and when each device was last active. The payer's email is used to send the unlock code and, as a keyed hash (HMAC), to recover the licence. Stripe (payments), Resend (emails) and Cloudflare (hosting) are the processors. Full policy, in Italian and English: [`landing/public/legal/privacy.html`](landing/public/legal/privacy.html), served at <https://ar.gxware.org/legal/privacy> and linked from the app menu.

## Development

```bash
cd app
npm install
npm run dev      # local dev server
npm test         # unit tests (Vitest)
npm run build    # production build in app/dist
```

Plain JavaScript (ES modules) with Vite, [idb](https://github.com/jakearchibald/idb), [fflate](https://github.com/101arrowz/fflate), [Lucide](https://lucide.dev) icons and the Plus Jakarta Sans font (self-hosted). Target devices: Android (Chrome) and iPhone (Safari).

### Native apps (Capacitor)

`app/android` and `app/ios` wrap the same build with [Capacitor](https://capacitorjs.com):

```bash
cd app
npm run build && npx cap sync      # copy app/dist into both shells
cd android && ./gradlew assembleDirectDebug   # debug APK (needs the Android SDK)
open ios/App/App.xcodeproj                    # iOS (needs Xcode)
```

Android builds one flavour, `direct`: the APK on GitHub Releases, with the in-app updater and the install permission (the app is not on Google Play; its package name and the upload key are registered for Android developer verification). Releases come from `.github/workflows/android-release.yml`: push a tag `android-v<version>` (the version in `app/package.json`, `-2`, `-3`… for another build of it) and it builds the APK, checks the APK's signature against the upload key and publishes `AR.apk` and `android.json` as the latest release, which installed apps read. The upload key is in the repository secrets (`ANDROID_UPLOAD_KEY`, `ANDROID_UPLOAD_KEY_PASSWORD`): never change it, or installed copies can no longer update. Invite and licence links open the apps through `/.well-known/assetlinks.json` and `apple-app-site-association` (`worker/src/appLinks.js`).

## Deploy

The app is served as static assets by a Cloudflare Worker on a custom domain:

```bash
cd worker
npm install
npm run deploy:app   # builds app/ and publishes it (see worker/wrangler.app.toml)
```

Change the `routes` pattern in `worker/wrangler.app.toml` to deploy it on your own domain.

## Project structure

```
app/       the app (src/, tests/, public/ icons and manifest; android/ and ios/ native shells)
worker/    the Cloudflare Worker: app hosting and the `/api/*` family sharing API
landing/   the product page and guide on ar.gxware.org (static, its own Worker: `cd landing && npx wrangler deploy`)
legacy/    the first single-file prototype, kept only as reference for its backup format
docs/      design notes and the implementation plan
```

Backups exported from the old prototype (`andata-ritorno-AAAA-MM-GG.json`) can still be imported with "Importa un backup".

## Roadmap

- [x] Configurable tabs
- [x] Local storage in IndexedDB, ZIP backups
- [x] Full-screen photo viewer, item editing
- [x] Offline, installable PWA
- [x] Optional categories and a quick filter
- [x] Photo rotation, Italian/English, iPhone support
- [x] Family sharing between phones
- [x] Privacy policy (public app, premium data on the server)
- [x] Landing site <https://ar.gxware.org> (product page and guide, in Italian and English)
- [x] Android app (APK on GitHub Releases, updates itself)
- [ ] iPhone app on the App Store

## Worker and API deploy notes

`worker/` holds the Cloudflare Worker that serves the app (static assets) and the family sharing API under `/api/*` (D1 + R2). One-time setup, in this order:

```bash
cd worker && npm install
npx wrangler d1 create andata-ritorno            # paste the id into wrangler.app.toml (database_id)
npx wrangler r2 bucket create andata-ritorno-photos
npm run db:init                                  # applies schema.sql to the remote database
# Secrets (interactive prompt; never commit values):
npx wrangler secret put STRIPE_SECRET_KEY --config wrangler.app.toml
npx wrangler secret put STRIPE_WEBHOOK_SECRET --config wrangler.app.toml
npx wrangler secret put EMAIL_HMAC_KEY --config wrangler.app.toml
npx wrangler secret put CODE_HMAC_KEY --config wrangler.app.toml
npx wrangler secret put RESEND_API_KEY --config wrangler.app.toml
npm run deploy:app
```

Then:

1. **Resend**: the domain `ar.gxware.org` must be verified in Resend (DNS records); unlock-code and licence-recovery emails are sent from `noreply@ar.gxware.org`.
2. **Stripe**: enable Managed Payments, then create two Payment Links, each with a single price and quantity fixed to 1: one year of family sharing (6,99 €) and the extra device slot (1,99 €, one-off). Turn on "Allow promotion codes" on both if you run offers. On both, set the success URL to `https://app.ar.gxware.org/unlock?session_id={CHECKOUT_SESSION_ID}`.
3. **Stripe webhook**: add an endpoint `https://app.ar.gxware.org/api/stripe/webhook` listening to `checkout.session.completed` and `checkout.session.async_payment_succeeded`; its signing secret is `STRIPE_WEBHOOK_SECRET`.
4. Put the two Stripe price ids in `PRICE_FAMILY` and `PRICE_SLOT` in `[vars]` of `wrangler.app.toml`. A family code bought with `PRICE_FAMILY` lasts one year (renewed in the app with another code); `PRICE_FAMILY_LIFETIME`, optional, names an older price whose codes never expire. Manual codes: `node scripts/code.mjs family` (one year) or `family --lifetime`.
5. **Build-time environment** for the app (read by Vite at `npm run deploy:app`, e.g. in the shell or `app/.env.production`, not committed if you prefer): `VITE_PAYMENTS=1` shows the purchase buttons (leave it unset to keep them hidden: manual codes work either way), `VITE_STRIPE_LINK_FAMILY` and `VITE_STRIPE_LINK_SLOT` point to `https://<your app>/api/buy/family` and `/api/buy/slot`. Those routes redirect to the two Payment Links set in `PAY_LINK_FAMILY` and `PAY_LINK_SLOT` (`[vars]` of `wrangler.app.toml`), and refuse family purchases while registrations are closed from the admin page. To sell from your own landing page, also set `SITE_ORIGIN` (it may then call `POST /api/checkout`, the embedded Checkout).
6. **Photo storage cap**: `MAX_TOTAL_PHOTO_BYTES` in `[vars]` of `wrangler.app.toml` (default 9 000 000 000 when unset) is the most photo bytes the server stores across all families, to stay inside R2's free 10 GB. Past it, new photos get `413 limit-storage` (items keep syncing, existing photos stay readable); deleting photos or purging a family frees space. The running total lives in the `usage` table (row `photo_bytes`), created and seeded by `schema.sql`. Photo rows have a `ready` flag: a row is written (not ready, hidden from list and get) when the bytes are reserved and turns ready once the R2 object exists, so an interrupted upload is simply re-sent by the next sync. The total counts every row, ready or not.

   A database created before the `usage` table and `ready` column existed needs, once: `ALTER TABLE photos ADD COLUMN ready INTEGER NOT NULL DEFAULT 1; CREATE TABLE usage (key TEXT PRIMARY KEY, bytes INTEGER NOT NULL); INSERT INTO usage (key, bytes) SELECT 'photo_bytes', COALESCE(SUM(size), 0) FROM photos;`. If the total ever drifts (for example after a manual cleanup), reconcile it with `UPDATE usage SET bytes = (SELECT COALESCE(SUM(size), 0) FROM photos) WHERE key = 'photo_bytes';` (all rows, ready or not).
7. **Manual codes** (Ko-fi, Satispay, PayPal, gifts), run with your Wrangler login from the repository root: `node worker/scripts/code.mjs family --remote` (or `slot`); `node worker/scripts/code.mjs recover <code> --remote` prints a licence-recovery link for a licence with no email on file.

The `RL_STRICT` / `RL_API` rate-limit bindings are optional: without them the API simply does not rate-limit. Never commit secret values. Tests: `npm --prefix worker test`.

## Contributing

Ideas, bug reports and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md), the [Code of Conduct](CODE_OF_CONDUCT.md) and, for vulnerabilities, [SECURITY.md](SECURITY.md). Not on GitHub? Write to hello@ar.gxware.org. The A/R name and logo are covered by [TRADEMARK.md](TRADEMARK.md).

## License

Copyright © 2026 Giovanni Solone. A/R is free software, released under the [GNU Affero General Public License v3.0](LICENSE): you may use, modify and redistribute it, and if you run a modified version as a network service you must make its source code available to its users under the same license.
