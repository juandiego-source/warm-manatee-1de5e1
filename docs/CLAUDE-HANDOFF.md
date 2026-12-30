# Sumak Ops — handoff for Claude

This is the development handoff for Sumak Ops. Read `docs/AUDIT-2027.md` for the full inventory, evidence, and gap analysis. Read `CHANGELOG.md` for what already shipped.

Do not put passwords, API keys, service-role credentials, webhook secrets, VAPID private keys, or upload secrets in git, chat, SQL files, or screenshots. The browser anon key is public by design. It is still not a credential to paste into new documents.

Production project: Supabase `nrnnpprcshkgroghhbro`.  
Live site: https://warm-manatee-1de5e1.netlify.app/  
Mail from: `office@sumaklawncare.com`.

## 1. Architecture

Sumak Ops is a small production system.

- `index.html` is the office app, the sub portal, and a fallback public quote page.
- `sw.js` is the service worker for push and a network-first shell cache.
- `netlify.toml` routes `/q/*` to `netlify/functions/public-quote.js` and `/pay/:invoiceId` to `netlify/functions/pay.js`. Every other path serves `index.html`.
- Supabase holds Auth, Postgres, Storage, Realtime, `pg_cron`, and the Edge Functions.
- Resend sends mail. Stripe Checkout takes card payments.
- SQL changes live in `sql/*.sql` and are applied by hand. A merge to `main` does not apply SQL and does not deploy Edge Functions.
- There is no CI workflow in the repo.

Repo `main` and the live database have drifted. Pull request #24 merged `sql/2026-10-27-security-hardening.sql`. As of 30 December 2026 that file is not fully applied live. Deployed `send-push` and `stripe-webhook` are older than the copies in the repo. Check live function source and live SQL before assuming the repo is what production runs.

## 2. Current functionality to preserve

Office:

- Sign-in, password reset, admin vs sub vs pending.
- Home attention list, jobs, calendar, clients, properties, merge, CSV import.
- Estimates, optional lines, AI line-item helper, PDF, email, Mark as Sent, public accept link.
- Invoices, batch invoice, duplicate-job guard, PDF, photo links and attachments, Mark as Sent, manual payment, Stripe card link.
- Recurring maintenance and visit generation.
- Subcontractors, invites, account linking.
- Reports and the sub payout ledger.
- Photos to file, activity log, recently deleted, notification bell, web push.

Sub:

- Assigned jobs only, accept, start, complete, directions, photos, site report, job messages, quote-request cost, own pay totals.

Public:

- `/q/<token>` estimate response.
- `/pay/<invoice id>` card checkout.

Automation:

- Friday recurring-job creation.
- Monday and Friday attention summary.
- 6pm Boise next-day reminder and 7pm Boise recap.
- Job assignment emails and pushes.
- Resend delivery tracking.
- Stripe webhook marks a card invoice paid.

Preserve these unless the owner explicitly approves a change. Do not rebuild a working flow because a newer pattern exists.

## 3. Automations

| Name | Schedule or trigger | Function |
| --- | --- | --- |
| `generate-recurring-jobs` | Friday 12:00 UTC | `process_recurring_services()` |
| `attention-summary` | Monday and Friday 14:00 UTC | `send_attention_summary()` |
| `sumak-next-day-reminder` | Hourly; sends at 18:00 America/Boise | `job-comms` reminder |
| `sumak-daily-recap` | Hourly; sends at 19:00 America/Boise | `job-comms` recap |
| Notification insert | `send_push_on_notification` | `send-push` |
| Job save | App | `job-comms` job_email |
| Sub status or photo | App | `job-comms` status |
| Resend events | Webhook | `resend-webhook` |
| Stripe events | Webhook | `stripe-webhook` |

`pg_cron` stores UTC. Boise daylight saving is handled only by the hourly jobs that check the Boise hour. The Friday and Monday/Friday jobs stay on fixed UTC hours, so their Boise clock time moves by one hour when the offset changes.

## 4. Endpoints and dependencies

Netlify:

- `GET /q/:token` — public estimate. Calls `get_public_quote`, `mark_quote_viewed`, `respond_to_quote`.
- `GET /pay/:invoiceId` — starts Checkout through Edge Function `pay-invoice`.

Edge Functions on the project:

- `send-email` — admin JWT. Resend. Records `email_events`.
- `job-comms` — user JWT or `x-cron-secret`. Job mail and push. Does not load client price.
- `send-push` — live copy is the older function. Repo copy is newer and is not what production runs.
- `smooth-handler` — admin only. Anthropic.
- `pay-invoice` and `stripe-checkout` — create Checkout sessions.
- `stripe-webhook` — live copy calls the 6-argument `apply_stripe_invoice_payment`. Repo copy calls the 9-argument version from the unapplied hardening SQL.
- `resend-webhook` — Svix signature.
- `office-upload-job-photo` — header secret. JPEG only.
- `office-send-job-email` — disabled, HTTP 410.

App RPC used by subs: `claim_subcontractor_invite`, `sub_accept_job`, `sub_set_job_status`, `sub_save_site_report`, `sub_submit_cost`.

Outside services: Supabase, Netlify, Resend, Stripe, Anthropic for the estimate helper, jsDelivr and cdnjs for browser libraries, Google Fonts.

## 5. Database schema

Core records: `customers`, `properties`, `subcontractors`, `profiles`, `jobs`, `estimates`, `estimate_items`, `invoices`, `invoice_items`, `recurring_services`, `services`, `cost_requests`.

Field records: `job_photos` (`kind` is `before`, `after`, or `other`), `pending_job_photos`, `job_messages`, `jobs.site_report`.

Money records: `jobs.client_price`, `jobs.sub_pay`, invoice totals, `sub_payments`, `sub_payment_jobs`, Stripe columns on `invoices`.

Comms records: `notifications`, `push_subscriptions`, `email_events`, `comms_dispatches`, `activity_log`.

Sub reads go through `sub_jobs` and `sub_cost_requests`. Those views omit client price, invoice totals, and margin. `jobs.client_price` stays on the admin path.

Job status check: `Pending`, `In Progress`, `Completed`, `Cancelled`. The sub status function also accepts a current status of `Scheduled`, but the table check constraint does not list `Scheduled`.

Soft delete: `jobs.deleted_at`, `customers.deleted_at`.

There is no leads, materials, video, share-link, or opt-out table.

## 6. Auth and permissions

- Supabase Auth email and password.
- `profiles.role` is `admin` or `sub`.
- A sub profile must have `subcontractor_id`. Otherwise the app shows Account pending.
- Admin policies use `is_admin()`.
- A sub cannot select `jobs`, `customers`, `estimates`, `invoices`, or `email_events`.
- A sub can select and change photos and messages only when `job_assigned_to_me(job_id)` is true.
- Storage bucket `job-photos` is private. The object path starts with the job id, or with `pending/` for unfiled photos.
- Hard rule: subcontractors never see client prices, margins, or extended cost. Their own `sub_pay` is visible in the current portal. A new field view should not add any office money field.

Live grants are wider than the repo hardening SQL. Authenticated still has TRUNCATE on office tables. `anon` can execute `process_recurring_services` and `send_attention_summary`. Treat that as a production defect to fix with the owner, not as intended design.

The live push trigger still embeds a privileged credential. Do not copy that function body into tickets or docs. The fix is the hardening SQL plus credential rotation, after a backup and owner approval.

## 7. Proposed improvements

Do these as separate pull requests. Do not mix a security deploy with a field-view redesign.

1. Reconcile production with already-merged hardening, after backup, and only with the matching function deploys.
2. Finish owner alerts: review PR #31, then SQL, `notify-owner`, and `send-push`.
3. Fix weekly QA defects: hidden message file input, dead routes, Subs and Reports navigation, bounce badge and bounce count.
4. Spanish field view for assigned jobs only.
5. Photo notes, during/problem kinds, upload retry.
6. QC review statuses that leave `Completed` meaning “billable” until the owner approves a billing change.
7. Payment reminders, estimate follow-ups, and opt-out.
8. Materials and a fuller office dashboard.
9. Video, share links, and inspection PDFs after the photo path is reliable.

The 2027 plan’s later rental and crew features stay out of this list until the owner asks.

## 8. Known risks

- Deploying repo `stripe-webhook` before the live payment function gains the new arguments will break card reconciliation.
- Deploying repo `send-push` without checking how the live trigger authenticates can stop push.
- Applying hardening SQL changes grants, quote rate limits, the push trigger, and the Stripe payment function. Read the file. Do not run it casually.
- Renaming job status `Completed` breaks invoicing, reports, and the attention summary.
- A share link or WhatsApp link that skips login, or that loads `jobs` instead of `sub_jobs`, can leak client prices.
- `job-photos` has no size limit. Video needs a limit and a preview path.
- Live `Permissions-Policy` blocks microphone and geolocation.
- Message photos skip compression. Older job photos are often several megabytes.
- Admin push subscriptions are stale (newest admin row 6 October 2026).
- One HTML file means one syntax error can take down the signed-in app.
- No backup procedure is documented. No staging project is documented.
- Public signup may still be on. Confirm in the Auth dashboard before relying on invite-only access.

## 9. Testing requirements

Run the repo tests that match the change:

```sh
node --test test/email-tracking.test.mjs test/job-comms-compose.test.mjs test/pay-link.test.mjs test/pdf-photos.test.mjs test/photo-mail.test.mjs test/stripe-card.test.mjs
sh test/sub-access.sh
```

`test/sub-access.sh` builds a throwaway local database. Do not point it at `nrnnpprcshkgroghhbro`.

Regression checklist. These flows must keep working after every change:

1. Admin sign-in, sign-out, and password reset.
2. Sub sign-in lands on My Jobs and cannot open office routes.
3. A pending sub sees Account pending and no job data.
4. Create and edit a client, property, job, estimate, and invoice.
5. Estimate email sends only when the admin confirms, and a failed send does not mark it sent.
6. Public estimate link opens, records a view, and accept/decline/change updates the estimate and the admin bell.
7. Invoice email includes the PDF. Photo links and attachments follow the two invoice checkboxes.
8. Manual Mark as Paid stores method, reference, and date.
9. `/pay/<invoice id>` opens Checkout for an unpaid invoice and refuses a paid one.
10. A Stripe test payment marks the invoice paid once. A repeated webhook does not pay it twice. Use Stripe test mode on staging, not a live client invoice.
11. Sub sees only assigned jobs, own pay, address, scope, photos, and messages. Sub does not see client price, margin, invoice total, or another sub’s jobs.
12. Sub accept, start, and complete change status. A failed status change does not toast success.
13. Job photo upload resizes, stores, and displays through a signed URL. Before/After/Other stays on the row.
14. Photos to file can be filed or dismissed. A sub cannot open that queue.
15. Assigning or rescheduling a job emails the sub when the admin leaves notify on.
16. Recurring plan generates visits without duplicating a live visit on the same plan and date.
17. Reports totals still match owed, paid, client collections, and profit for a known month.
18. Soft-deleted jobs and clients stay out of lists and can be restored.
19. `/q/` and `/pay/` still work when the visitor is logged out.
20. Phone layout: tab bar stays at the bottom, sheets can be closed, Home does not show a stray file input.
21. After a deploy, a refresh loads the new `index.html`. The service worker cache name changes when the shell changes.

For a field-view change, add: Spanish labels, assigned jobs only, no client money in the page source, and a submit that does not mark the job Completed until the owner says that is the rule.

## 10. Development priorities

1. Document and preserve. This handoff and the audit are that step.
2. Production safety: backup, staging, hardening drift, push credential, PR #31.
3. QA defects the owner already sees every week.
4. Mobile field view, then a test with Alejandro.
5. Photo reliability and QC.
6. Sales follow-up and payment reminders.
7. Dashboard depth and subscriptions, after the operating flows are stable.

## 11. Open decisions

- Apply live hardening and rotate the service-role credential?
- Merge and deploy PR #31?
- Staging: second Supabase project, or a paid branch?
- Keep showing subs their own pay on the field view?
- Store photo location, and with what consent?
- When does Submitted for review become the step before Completed?
- Is QuoteIQ still required for any live quoting?
- Close stale draft PR #10 and stale issues #6 and #7?
- Confirm the Supabase plan before storing video.

## 12. Development process

- Work on a branch. Open a pull request. Do not push directly to `main`.
- One concern per pull request when the change can be split: SQL, function, and UI can be stacked, but the PR must say the deploy order.
- Update `CHANGELOG.md` in the same pull request.
- Do not commit secrets. Use function secrets and Vault. If a secret appears in a diff, stop and rotate it.
- Separate development from production. Preferred: a staging Supabase project with its own URL and anon key, and a Netlify deploy preview or a staging site that points at staging only. A Supabase branch is acceptable if the plan includes it. Never point a preview build at production data.
- Before a production migration: dump the database, list storage objects, write the rollback SQL or the restore step, and get owner approval.
- Apply SQL in the order the pull request states. Then deploy functions. Then publish the site. Then run the regression checklist.
- Rollback: republish the previous site commit, redeploy the previous function build, and restore the database dump if the migration changed data or removed a column. Storage deletes are not undone by a database restore. Do not delete photo objects as part of a rollback unless the owner asks.
- Edge Function JWT settings are part of the deploy. `config.toml` is the repo record. Confirm the dashboard after deploy.
- Grok and Claude should not edit the same branch at the same time. The second agent rebases or starts from the merged result.

## 13. Who does what

Grok is the operations assistant. Grok uses the live app and its data during the week.

Grok should:

- Watch Home, unpaid invoices, bounced mail, unscheduled jobs, and sub submissions.
- Draft client and sub messages for the owner to send.
- Record what the owner reports from weekly QA.
- Read production data when the owner asks, without writing schema or deploying.
- Refuse to paste secrets into chat or docs.
- Open a clear bug note for Claude: screen, record number, expected result, actual result.

Claude should:

- Change code, SQL, and functions on a branch.
- Keep the regression checklist green.
- Write the deploy order and the rollback step in the pull request.
- Leave production deploys and production SQL for owner approval.
- Avoid drive-by refactors of working invoice, estimate, pay, and sub-access flows.

Neither agent merges to `main` or runs production SQL unless the owner explicitly asks for that step. If both are asked to work, Grok describes the operating need and Claude implements it. Grok does not “quickly fix” production while Claude has an open pull request on the same files.

## 14. Pull requests still open

- PR #31, owner email when a client responds to an estimate, and when a card payment lands. Not merged. Not deployed. Needs SQL, `notify-owner`, and a `send-push` deploy after merge.
- PR #10, draft from October. Live cron already has the attention summary, and subs already change status through an RPC. Re-check before using any of that draft.

## 15. Local orientation

```
index.html
sw.js
netlify.toml
netlify/functions/public-quote.js
netlify/functions/pay.js
sql/
supabase/functions/
supabase/config.toml
docs/photo-attachments.md
docs/AUDIT-2027.md
docs/CLAUDE-HANDOFF.md
CHANGELOG.md
test/
```

Start with `docs/photo-attachments.md` before changing photos or invoice mail. Start with `sql/2026-10-23-sub-access.sql` before changing what a sub can read.
