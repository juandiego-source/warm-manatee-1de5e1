# Photo documentation, phase 1

This adds CompanyCam-style photo notes on top of the current job photo flow. Jobs, estimates, invoices, sub pay, statuses, and the existing before/after invoice attachments stay as they are.

Video, voice notes, GPS, and the Spanish field view are not in this phase. The new columns `media_type`, `taken_at`, `preview_path`, and `extra` are reserved so those can be added later without rewriting existing photo rows.

## What changed

- Photo kinds are Before, During, After, Problem, and Other. Existing Before, After, and Other photos keep that meaning.
- Each photo can have an optional note. The live `caption` column already existed. Two photos already have a note, and those notes stay.
- Admin job and invoice screens show a Before/After comparison when those photos exist.
- An admin can copy a 30-day SUMAK link for one photo or the whole job set and paste it into WhatsApp. The page shows branding, address, date, photos, and notes. It does not show prices, sub names, sub pay, or margins. Subs cannot create share links. The sub screen hides the button, row security and a table trigger reject a sub insert, and `photo-share` only opens an existing link.
- An admin can download an inspection PDF from the job screen and from the invoice screen. Invoice email sending is unchanged. Attaching that inspection PDF to property-manager emails is a possible follow-up.
- Phone uploads still resize in the browser. A failed upload retries, then shows Saved or Failed with a Retry button.
- The `job-photos` bucket gets a 20 MB limit. Existing files stay. Message photos still upload the original image type.

Subs still read jobs through `sub_jobs`. They still cannot see client prices or margins.

## Deploy

Nothing in this pull request is applied to production until the owner says so. A merge does not run SQL and does not deploy functions.

Do these after merge, in this order. Do **not** deploy `stripe-webhook` or `send-push` for this change. Do **not** run the hardening SQL as part of this.

1. Take a database dump and a storage listing.
2. Paste `sql/2026-12-31-photo-docs.sql` into the Supabase SQL editor as postgres and run it once. It is safe to run again. It does not delete photos.
3. Deploy the share function with the JWT check off:

   ```sh
   supabase functions deploy photo-share --no-verify-jwt --project-ref nrnnpprcshkgroghhbro
   ```

   Confirm in the dashboard that `photo-share` has JWT verification off.
4. Optional: deploy `office-upload-job-photo` only if the photo bot should file During or Problem photos. The office and sub apps do not need that deploy.

   ```sh
   supabase functions deploy office-upload-job-photo --no-verify-jwt --project-ref nrnnpprcshkgroghhbro
   ```

5. Publish the Netlify site so the app, `/s/*` route, and `photo-share` function go live together.
6. Leave `send-email` as it is. During, Problem, and Other attachments still use `photo-N.jpg` names, which the live mailer already accepts.

Until steps 2, 3, and 5 are done, old photo upload still works. New kinds, notes, share links, and the inspection PDF need the SQL and the site.

## Rollback

1. Republish the previous Netlify commit.
2. If `photo-share` was deployed, delete that function or leave it unused. Old links then stop opening.
3. The SQL does not need a down migration for the app rollback. Extra columns and the share table can stay. They do not change job, invoice, or pay behavior.
4. If the owner wants the old kind check back, first confirm no photo uses `during` or `problem`, then restore `CHECK (kind IN ('before', 'after', 'other'))`. Do not delete photo files as part of rollback.
5. The 20 MB bucket limit can be cleared with `UPDATE storage.buckets SET file_size_limit = NULL WHERE id = 'job-photos';` if a current upload needs more room.

## Test plan

```sh
node --test test/photo-docs.test.mjs test/pdf-photos.test.mjs test/photo-mail.test.mjs test/email-tracking.test.mjs test/pay-link.test.mjs test/stripe-card.test.mjs test/job-comms-compose.test.mjs
sh test/sub-access.sh
```

`test/sub-access.sh` uses a throwaway local database. Do not point it at `nrnnpprcshkgroghhbro`.
