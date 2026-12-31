# Job photo attachments

Phase 1 documentation extras (During/Problem, notes, share links, inspection PDF) are in `docs/photo-docs-phase1.md`. This file is still the invoice photo-attachment path.

Property managers get before-and-after photos as real JPEG files on an invoice email. The PDF stays attached. Photo links still work when that box is checked.

Nothing in this change sends mail by itself. An invoice goes out only when an admin presses Send.

## What changed

- Each `job_photos` row has `kind`: `before`, `after`, or `other`. Rows that already exist become `other` and stay on the job.
- The job screen and the invoice screen group photos into Before and After. Other is shown when a photo has no type yet. The type is chosen at upload and can be changed later.
- `invoices.attach_job_photos` remembers the "attach files" choice. It defaults to off, so invoices that already go out with links keep doing that until someone turns files on.
- On send, files are JPEGs resized in the browser to about 1600px on the long edge. When attach is on, the PDF also gets Before, After, and Other pages (at most 8 photos, about 2.5 MB of JPEG data). Separate JPEG files are still attached when the whole email stays under about 5 MB. Photos that do not fit the PDF are called out on the invoice. Photos that do not fit as files stay as 30-day links.
- `office-upload-job-photo` accepts a photo from the automation. A call with `job_id` and `kind` files it the same way the app does. A call that includes a work-order or address match, or `stage: true`, only holds the photo for review.
- Photos to file show on the office home screen and under More. An admin picks the job and the type, then presses File on this job. Dismiss does not add the photo to a job.
- `office-send-job-email` stays disabled and returns 410.

The PDF photo pages and the separate files share one about-5 MB email budget. The PDF is built first. Separate files fill whatever room is left.

Subs still cannot read client prices, invoice totals, or margins. The review queue is admin-only. Staged files live at `pending/<id>.jpg` in the private `job-photos` bucket, which the assigned-sub storage policy does not open.

## Deploy

There is no CI deploy for SQL or Edge Functions. Run this from a machine logged into the Supabase CLI, against project `nrnnpprcshkgroghhbro`. Do not skip the SQL. The app hides the new columns until they exist, but the bot cannot stage photos until the tables exist.

1. Paste `sql/2026-12-04-job-photo-kinds.sql` into the Supabase SQL editor as postgres and run it once. It is safe to run again. It does not delete photos and it does not send email.
2. Generate a secret and store it as a function secret. Do not commit it, paste it into the app, or put it in a log.

   ```sh
   openssl rand -base64 32
   supabase secrets set OFFICE_PHOTO_UPLOAD_SECRET=<that value> --project-ref nrnnpprcshkgroghhbro
   ```

   The value must be at most 200 characters. It is only for this upload endpoint. Do not reuse the service role key.
3. Deploy the two functions that changed. `config.toml` turns the gateway JWT check off for the upload function only. Leave the check on for `send-email`.

   ```sh
   supabase functions deploy office-upload-job-photo --project-ref nrnnpprcshkgroghhbro
   supabase functions deploy send-email --project-ref nrnnpprcshkgroghhbro
   ```

   The upload function does not decode images. Supabase Edge cannot load a remote module at request time, and it cannot load the native imagescript addon. The office app already resizes photos in the browser. A bot must send a JPEG already resized to about 1600px. The function checks the secret, then the type, JPEG magic bytes, and the 12 MB cap, and stores those bytes. A missing or wrong secret returns 401. `send-email` does not decode images. Redeploy only:

   ```sh
   supabase functions deploy office-upload-job-photo --no-verify-jwt --project-ref nrnnpprcshkgroghhbro
   ```

   Confirm in the dashboard that `office-upload-job-photo` has JWT verification off, and that `send-email` still has it on.
4. Leave `office-send-job-email` as it is. Deploying the copy in this repo only keeps the 410 response. Do not connect a bot to it.
5. Publish the site the way it is published today (Netlify). The app loads `supabase/functions/_shared/photo-pack.js` and `supabase/functions/_shared/pdf-photos.js` from the site. Neither file contains a secret. `pdf-photos.js` decides which photos become PDF pages. `send-email` does not import it, so a PDF-page change does not need a function deploy.

## Photo pages in the PDF

When "Attach photo files" is on, download, print, and the emailed PDF include extra pages after the invoice. Each page is headed SUMAK, then Before, After, or Other, plus the job address. One or two photos per page. Other photos come after Before and After. Pages do not include a sub name, sub pay, or client price.

Separate JPEG files are still attached when they fit in the same about-5 MB email. The PDF is built first, so a large photo PDF leaves less room for those files. Files that do not fit stay as links. That keeps a printable set inside the PDF and loose files for the property manager when the mailbox can take them.

After this change is merged, publish the Netlify site. Do not redeploy `send-email` or `office-upload-job-photo` for the PDF pages, and do not re-run the SQL.

`RESEND_API_KEY` is unchanged.

## Bot contract

`POST https://nrnnpprcshkgroghhbro.supabase.co/functions/v1/office-upload-job-photo`

Header: `x-sumak-upload-secret: <OFFICE_PHOTO_UPLOAD_SECRET>`

Do not put the secret in the URL or the JSON body. The function does not log it.

File onto a job (the job is already known):

```json
{ "job_id": "<uuid>", "kind": "before", "content_type": "image/jpeg", "image_base64": "<jpeg, already about 1600px, max 12 MB>" }
```

Hold a photo from a sub's email until an admin confirms it:

```json
{
  "stage": true,
  "kind": "after",
  "image_base64": "<jpeg, already about 1600px>",
  "match_via": "work_order",
  "match_label": "SMK-12345",
  "source_note": "short note, 160 characters"
}
```

`match_via` may be `work_order` or `address`. An address match is the full address, and only when exactly one open job has it. A partial address is not matched. `match_label`, `match_via`, or `suggested_job_id` always stages, even if `job_id` is also sent. `job_id` is then only a suggestion.

Kind is `before`, `after`, or `other`. A blank kind becomes `other`.

Limits: 8 calls a minute and 30 every 10 minutes. Send a JPEG already resized to about 1600px on the long edge, quality about 80, at most 12 MB. The function stores those bytes. PNG is rejected. The office app does that resize in the browser before its own uploads.

The response for a staged photo is `{ "mode": "staged", "pending_id", "suggested_job_id", "job_number", "kind" }`. It does not include prices. A direct file returns `{ "mode": "filed", "photo_id", "job_id", "kind" }`.

## Test plan

Automated, from this repo:

```sh
node --test test/pdf-photos.test.mjs test/photo-mail.test.mjs test/email-tracking.test.mjs
sh test/sub-access.sh
```

The SQL script builds a throwaway local database. Do not point it at the hosted project.

Manual, after the SQL and the functions are deployed, with a test job rather than a client property:

1. Open a job and upload one Before photo and one After photo. Both groups show on the job. Change one type with the menu under the thumbnail. Reload and confirm it stuck.
2. Open the invoice for that job. The same Before and After groups show. Leave "Email photo links" on and turn "Attach photo files" on. Press Email to Client and send it to your own inbox, not a property manager.
3. The message has the PDF, `before-1.jpg` and `after-1.jpg`, and the photo links. A job with many large photos attaches as many as fit under about 5 MB and links the rest. The send toast says how many were attached.
4. Send an invoice with both photo boxes off. The email has the PDF and no photos. Send an estimate. It still has no photo files.
5. Call the upload function with `stage: true`, a work order, and a test image. The photo appears under Photos to file. It is not on the job yet. Change the job and the type, then press File on this job. It shows in that job's group. Dismiss a second one and confirm it never appears on a job.
6. Sign in as a sub. The job's before/after photos are visible. Prices, invoice totals, and Photos to file are not.
