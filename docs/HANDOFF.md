# Buzzbite: handoff (4 December 2026)

Start here in a new session. No secrets are in this file; all keys live in Vercel (sensitive) or the cloud environment's network secrets.

## The two codebases
- **App**: this repo (`content-studio`, GitHub `dapotej/buzzbite_studio`). Next.js 15 on Vercel → app.buzzbite.io. Neon Postgres (`DATABASE_URL`). Push to `main` and Vercel deploys (~3–4 min). The local remote still points at the old repo name; pushes are redirected and work. Don't try to change the remote.
- **Website**: `buzzbite_landing` → Cloudflare Pages → buzzbite.io (static; consent banner in `consent.js`, ChatGPT ads pixel loads only after consent).
- Vercel project `prj_WmGt9Mfgf67bqEbDabu9Wpd4cSNB`, team `team_ZRx9uqhzOrOU4nlSseM5riFw`. Plan: **Hobby** (free). Runtime logs are kept 1 hour.

## Testing locally
- `set -a; . ./.env.local; set +a` gives `DATABASE_URL` only (no Anthropic, fal, R2 or Unsplash keys locally). Use `npx tsc --noEmit` and `npm run build` before pushing.
- Admin actions (Admin → Settings) need the owner signed in, so the user presses those buttons; read results from Vercel runtime logs.

## What changed in the last session
1. **Freshness**: design rotation, learning from results, variants, AI illustrations; seasonal calendar (`src/lib/seasons.ts`).
2. **ChatGPT ads pixel** (`src/components/AdPixel.tsx`) for registration, trial and subscription; website consent banner.
3. **Stripe**: SaaS tax code for Managed Payments; promo codes made in the Stripe dashboard are imported on first use.
4. **Connection limits** (`src/lib/connections.ts`): trial gets 1 social account and no ad account; paid gets one per platform per brand.
5. **Brand guidelines**: design-system artifact and a 36-slide deck on claude.ai (real Unsplash photos, never cropping heads or products, photos in tiles stay upright).
6. **Safe cropping**: each photo gets a focus point (`media.focus`, `src/lib/focus.ts`), used as CSS object-position in posts and ads. New photos only; existing ones were not backfilled.
7. **Real photos from Unsplash** (`src/lib/stock.ts`, `pickStockPhoto` in `src/lib/ai.ts`): the planner writes `stockQuery`; Claude picks a photo or rejects them all; credit is stored on `media.credit` and shown in Review. Brand setting `photoSource`: `mix` (default) / `stock` / `ai`. Product shots always use AI from the product photos.
8. **Buzzbite's own brand kit** in the DB was updated to the new guidelines (global audience, real photos, "social posts").
9. **Storage moved to Cloudflare R2**:
   - All file code goes through `src/lib/files.ts` (server) and `src/lib/uploadFile.ts` (browser, signed PUT). `src/lib/fileHosts.ts` has `isOurFile`.
   - Files are served from `https://media.buzzbite.io` (bucket `buzzbite-media`).
   - If R2 refuses a save, it falls back to Vercel Blob so nothing is lost.
   - All 195 in-use files were copied and the DB now points only at media.buzzbite.io.
   - Admin → Settings → Media storage has Test R2, Move old files, Check storage and Remove buttons. The clean-up (`src/lib/storage.ts`) also runs in the daily cron.

10. **TikTok (Step 1)**, through Zernio:
   - `tiktok` is a platform; posts have a `tiktok` caption (older posts fall back to Instagram's), and TikTok uses the Instagram files (video, or images as a photo post).
   - TikTok requires per-post choices and consent. The Review box (`src/components/TikTokSettings.tsx`) reads the account's options from `/api/brands/[id]/social/tiktok` and saves `publishing.tiktok`. Without it, TikTok is skipped (`postTargets` in `src/lib/publish.ts`). A changed post clears it.
   - Step 2, not done: 9:16 versions of single-image posts, draft (Creator Inbox) mode, TikTok follower charts.

## Free posts (branch claude/free-posts)

- A website form whose source ends in `#free-posts` (the hero form on buzzbite.io/accountants) creates a prospect and makes a pack in the background: reads their site, builds a brand kit and 3 still posts, in Buzzbite's internal workspace (`src/lib/prospects.ts`). At most 25 automatic packs a day; one per website domain.
- Admin → Free posts (`/admin/prospects`): add a prospect by hand, edit posts (normal review page), send the email, copy the link, see opened and signed-up. "I check first" (default) or "Send straight away".
- The prospect's private page is `/p/<token>` (public, noindex). "Start my free trial" goes to `/signup?claim=<token>`, which works even while sign-ups are invite-only, and moves the brand and posts into the new workspace, then opens setup at step 2.
- Needs the `prospects` table (db/schema.sql, v23) applied before deploying: `listBrands` reads it.

## Open items / next steps
- **Remove the old Vercel Blob copies**: Admin → Settings → Media storage → Check storage → Remove. Blob files of posts approved but not yet posted are kept until they go out.
- **Unsplash production access**: the demo limit is 50 searches an hour. Apply in the Unsplash dashboard with screenshots of the credit line in Review.
- **Vercel Hobby is non-commercial**: Buzzbite takes payments, so plan the move to Pro.
- **Optional**: backfill focus points for existing post and ad photos; cover reels and presenters with safe cropping.
- **Seasonal reminders** are scheduled tasks bound to the previous session, from Jan 5 to Nov 1, 2027. If that session is archived, re-create them in a new one: Valentine/Ramadan/Mother's Day (Jan 5), Easter (Feb 15), Eid al-Adha (Apr 5), back to school (Jul 26), Nigeria Independence (Aug 23), Halloween (Sep 20), Black Friday (Oct 11), Christmas/New Year (Nov 1).

## Ground rules that still apply
- Never ask for secrets in chat; the user adds keys in Vercel as sensitive variables. Redeploy after any env change.
- Keep the user's email private; never commit secrets.
- Only delete test data or data the user asked to delete.
- The Stripe connector is sandbox-only. The Paystack key is a cloud-environment network secret.
- Don't mint session cookies or act as the user.
- The cloud environment "Buzzbite2.0" allows: Neon, Zernio, app/buzzbite.io, the Blob host, images.unsplash.com and media.buzzbite.io.
