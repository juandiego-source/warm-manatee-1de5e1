# Sumak Ops — 2027 audit

Audit date: 30 December 2026.  
Scope: documentation only. No app code, SQL, Edge Functions, config, or production data was changed. Nothing was deployed.  
App: Sumak Ops, SUMAK Lawn Care operations. Live site: https://warm-manatee-1de5e1.netlify.app/  
Database, auth, storage, and Edge Functions: Supabase project `nrnnpprcshkgroghhbro` (name “Sumak Operation App”, region `us-east-1`, Postgres 17, status healthy).  
Email: Resend, from `office@sumaklawncare.com`. Card payments: Stripe Checkout.

This document inventories what exists, marks what was verified, and maps the 2027 plan onto the current system. The companion handoff is `docs/CLAUDE-HANDOFF.md`. History is in `CHANGELOG.md`.

## How to read this

**Evidence**

- **VERIFIED** — seen in the repo on `main` (`2b58ee4`), in a read-only query of the live database, in a read-only fetch of a deployed function, or in a read-only HTTP check of the live site.
- **ASSUMING** — depends on dashboard settings, secrets, billing plan, or a signed-in session that this audit did not open.

**Status**

- **Working, preserve it**
- **Working, could improve**
- **Unfinished or unreliable**
- **Missing and needed**

A signed-in click-through of Home, the sub portal, and a real estimate link was not done. Routing and badge bugs below are confirmed from code and from the live HTML. Live row counts are totals only. No customer names, emails, or tokens are recorded here.

## Top findings

**Solid and worth keeping**

- One office app covers clients, properties, jobs, calendar, estimates, invoices, recurring maintenance, sub pay, and a sub portal.
- Subs read jobs through `sub_jobs`, which omits `client_price`. Invoice, estimate, and customer tables are admin-only under row security.
- Clients can open a tokenized estimate at `/q/<token>` and pay an invoice at `/pay/<invoice_id>`.
- Office email goes out only when an admin presses Send. `office-send-job-email` is a 410 stub.
- Recurring visits, the Monday/Friday attention summary, the 6pm next-day reminder, and the 7pm recap are scheduled and their recent runs succeeded.
- Job photos live in a private bucket. The job screen shows them through signed URLs.

**Broken, drifted, or risky**

- The repo and the live database are not the same. Pull request #24 merged security hardening into git. The live database never received that SQL: `quote_action_buckets` is missing, cron functions are still executable by `anon`, `admin_jobs` is still a security-definer view, and the live Stripe payment function still has the older 6-argument signature.
- The live `trigger_send_push` function still contains a privileged service-role credential in its body. The value is omitted from this document. Vault currently holds only `cron_secret`. After the trigger is rewritten, that credential should be rotated.
- The deployed `send-push` function is an older build than the repo. It does not check that the caller is an admin or a cron, and it does not delete incomplete subscription rows.
- The deployed Stripe webhook matches the older 6-argument payment function. The repo webhook calls the 9-argument function from the unapplied hardening SQL. Deploying the repo webhook before that SQL would stop card payments from marking invoices paid.
- `job-photos` already holds about 1.02 GB across 209 objects. 126 of those objects are over 2 MB, and 68 are over 8 MB. New browser uploads resize to about 1600px. Older files and message-thread photos do not.
- Admin web-push subscriptions were last saved on 6 October 2026. A client estimate response currently writes a bell notice and attempts push. It does not email the office. Pull request #31 addresses that and is not merged.
- Weekly QA items are real in code: the tab bar has no Subs or Reports, `/activity`, `/notifications`, `/plans`, and `/payouts` fall through to Home, a file input is visible, and a paid invoice can still show Bounced.

**Biggest gaps versus the 2027 plan**

- No CompanyCam-style documentation: no video, voice notes, problem category, annotations, share links, inspection PDFs, or offline upload queue.
- No Spanish field view. The current sub portal is English, shows the sub’s own pay, and uses the same dense job screen as the office.
- Job status is Pending / In Progress / Completed / Cancelled. There is no Submitted for review, Corrections required, or owner approval gate.
- No lead pipeline, follow-up sequences, booking page, irrigation campaign, payment-reminder mail, review request, or marketing opt-out.
- Reports cover sub pay, client collections on those jobs, and a simple profit of client price minus sub pay. There is no materials ledger, recurring-revenue view, conversion, retention, or callback tracking.
- The repo contains no backup script, dump, or restore procedure.

## 1. Architecture

| Piece | What it is | Evidence | Status |
| --- | --- | --- | --- |
| Staff and sub UI | One file, `index.html` (~8,800 lines), plus `sw.js` | VERIFIED | Working, could improve |
| Hosting | Netlify static site and two Netlify functions | VERIFIED live headers and routes | Working, preserve it |
| Database and auth | Supabase Auth, Postgres, Storage, Realtime | VERIFIED project status and schema | Working, preserve it |
| Office mail | Edge Function `send-email` via Resend | VERIFIED deployed, JWT check on | Working, preserve it |
| Card pay | `/pay/:id` → Netlify `pay` → `pay-invoice` → Stripe Checkout → `stripe-webhook` | VERIFIED functions deployed; 12 invoices marked Card (Stripe); last such payment 4 Nov 2026 | Working, could improve |
| Public estimate | `/q/:token` → Netlify `public-quote` → `get_public_quote` / `respond_to_quote` | VERIFIED unknown token returns 404 | Working, preserve it |
| Source control | GitHub `juandiego-source/warm-manatee-1de5e1`, default branch `main` | VERIFIED | Working, could improve |
| CI | No `.github` workflows in the repo | VERIFIED | Missing and needed |
| Staging | No staging project, Supabase branch, or documented Netlify preview process in the repo | VERIFIED repo; ASSUMING Netlify preview setting | Missing and needed |

The browser talks to Supabase with the public anon key. That key is designed to be public. Row security is what keeps a sub or a stranger off office tables. The service role key must stay in function secrets and, after hardening, in Vault. It must not stay inside a database function body.

Schema changes today are SQL files under `sql/`, pasted by hand. Supabase migration history lists only seven named migrations, from email tracking through job photo kinds. Earlier tables were created outside that history. `supabase/config.toml` only turns the gateway JWT check off for `job-comms`, `resend-webhook`, `stripe-webhook`, and `office-upload-job-photo`.

## 2. Screens and features

### 2.1 Sign-in and roles

| Item | Detail | Evidence | Status |
| --- | --- | --- | --- |
| Email and password sign-in | Supabase Auth. Session restore on load. Token refresh does not re-run login, so a send in progress is not closed. | VERIFIED `index.html` | Working, preserve it |
| Register | Open registration form. New profiles default to role `sub`. Invite query `?invite=<sub id>` can link the login. | VERIFIED | Working, could improve |
| Password reset | Reset email returns to the current path. Recovery screen sets a new password. | VERIFIED | Working, preserve it |
| Pending account | A sub login with no `subcontractor_id` sees “Account pending”. | VERIFIED | Working, preserve it |
| Roles | `profiles.role` is `admin` or `sub`. Live: 1 admin profile, 4 linked sub profiles. | VERIFIED | Working, preserve it |
| Leaked-password protection | Supabase advisor: disabled. | VERIFIED advisor | Working, could improve |
| Public signup | Hardening notes say to turn signup off in the Auth dashboard. Whether that was done is not visible from SQL. | ASSUMING | Unfinished or unreliable |

### 2.2 Admin navigation and Home

| Item | Detail | Evidence | Status |
| --- | --- | --- | --- |
| Tab bar | Home, Jobs, Calendar, Clients, Estimates, Invoices. `NAV_ORDER` matches that list. | VERIFIED code and live HTML | Working, could improve |
| Subs and Reports | Both screens exist. They open from the More menu, and from `/subs` and `/reports`. They are not on the tab bar. The Subs screen comment says “hamburger-only destination now”. | VERIFIED | Working, could improve |
| More menu | Photos to file, Subcontractors, Reports, Notification Status, Activity Log, Merge clients, Recently Deleted. | VERIFIED | Working, preserve it |
| Home attention list | Bounced mail, completed jobs not invoiced, unsent invoices, invoices unpaid over 30 days, estimates still Sent after 7 days from **created** date, jobs missing a sub or date, site reports with Watch or Problem. | VERIFIED | Working, could improve |
| Home tiles and widgets | Awaiting client, To schedule, Unpaid, Waiting on a client, Needs scheduling, This week, Photos to file, Recently Deleted. | VERIFIED | Working, preserve it |
| Stray file input | `#photo-file-input` is hidden. `#job-message-file` is a sibling with no hide rule. A browser draws that as a “Choose File” control on every screen, including Home, because the inputs sit outside the views. Live HTML contains the unhidden input. | VERIFIED | Unfinished or unreliable |
| Unknown paths | `pageFromPath` returns `dashboard` when the first path segment is not in `PATH_VIEW`. `/activity`, `/notifications`, `/plans`, and `/payouts` are absent from that map. Netlify serves `index.html` for those paths (HTTP 200). After sign-in, `applyRoute` shows Home. | VERIFIED code and live HTTP; signed-in render ASSUMING from that code | Unfinished or unreliable |

### 2.3 Jobs, calendar, maintenance

| Item | Detail | Evidence | Status |
| --- | --- | --- | --- |
| Job list | Search, filters All / Unpaid / Pending / In Progress / Completed / Cancelled. Create and edit jobs. Soft delete and Recently Deleted restore. | VERIFIED | Working, preserve it |
| Job detail | Client, address with maps link, scope, schedule, assignment, client charge, sub pay, profit, notes, site report, before/after/other photos, message thread, Start / Complete, Mark as Paid, invoice action, Notify Sub. | VERIFIED | Working, preserve it |
| Directions | Address opens a maps URL. The phone’s maps app handles the route. The app does not request geolocation. Live `Permissions-Policy` sets `geolocation=()`. | VERIFIED | Working, could improve |
| Calendar | Month grid, unscheduled jobs, day list. Recurring plans appear as upcoming. | VERIFIED | Working, preserve it |
| Maintenance plans | Weekly, every 2 weeks, monthly, pause, end date, generate visits, regenerate visits. Friday cron also creates due visits. | VERIFIED | Working, preserve it |
| Duplicate visit guard | Cron skips a plan date that already has a live job. Older duplicate visits can still exist from before the guard. | VERIFIED function body; historical duplicates not re-counted | Working, could improve |
| Job numbers | App insert uses `SMK-` plus the last 5 digits of `Date.now()`. Cron uses `SMK-` plus 5 hex characters from `md5(random())`. | VERIFIED | Working, could improve |

### 2.4 Clients

| Item | Detail | Evidence | Status |
| --- | --- | --- | --- |
| Client list | Search by name, initials, phone, email, city. Create, edit, soft delete, restore. | VERIFIED | Working, preserve it |
| Properties | Multiple addresses per client. | VERIFIED | Working, preserve it |
| Contacts and billing email | `customers.contacts` jsonb and `billing_email`. | VERIFIED schema | Working, preserve it |
| CSV import | Import modal parses CSV. | VERIFIED | Working, could improve |
| Merge | Move jobs, invoices, and properties onto one client and archive the other. | VERIFIED | Working, preserve it |
| Lead records | No leads table, source, or pipeline stage. | VERIFIED | Missing and needed |

Live totals, not a quality judgment: 69 clients, 92 properties.

### 2.5 Estimates and the public quote page

| Item | Detail | Evidence | Status |
| --- | --- | --- | --- |
| Estimate list | Draft, Sent, Approved, Declined. Search. Optional lines. Margin or cost pricing on the office form. | VERIFIED | Working, preserve it |
| AI line items | `smooth-handler` calls Anthropic. Admin only. Deployed function entrypoint is still named `ai-estiamte.ts`. | VERIFIED deploy metadata; ASSUMING the Anthropic secret is set | Working, could improve |
| Send estimate | Admin picks recipients. `send-email` attaches a PDF. Success records `sent_at` and `email_events`. A failed send does not mark the estimate sent (fixed in PR #25). | VERIFIED code | Working, preserve it |
| Mark as Sent | Estimate and invoice actions exist. GitHub issue #7 is still open even though PR #8 added the action. | VERIFIED code; issue tracker stale | Working, preserve it |
| Public page | `/q/<token>`, `/quote/<token>`, and `/?quote=<token>`. Client can accept, decline, or request changes, and can select optional lines. Page shows client prices. It does not show cost or margin. | VERIFIED Netlify function and SQL | Working, preserve it |
| View tracking | `mark_quote_viewed` stores `viewed_at` and `view_count`. | VERIFIED | Working, preserve it |
| Office alert on response | `respond_to_quote` writes an admin notification. A trigger calls `send-push`. There is no office email on `main`. | VERIFIED | Unfinished or unreliable |
| Quote rate limit | Repo SQL adds `quote_action_buckets` and `quote_rate_allow`. Live database has neither. | VERIFIED | Unfinished or unreliable |
| Mutually exclusive options | Issue #6 asked for option groups. Optional lines and a live selected total exist. Named option groups do not. | VERIFIED | Working, could improve |

### 2.6 Invoices and payments

| Item | Detail | Evidence | Status |
| --- | --- | --- | --- |
| Invoice list | Unpaid, Paid, Overdue. Unpaid view ages invoices into 0–30, 31–60, 61–90, 90+. | VERIFIED | Working, preserve it |
| Create from job or estimate | One invoice per job guard. Batch “Ready to invoice”. | VERIFIED | Working, preserve it |
| PDF | html2pdf in the browser. Business phone on client documents. Before/After/Other pages when attach-files is on, at most 8 photos. | VERIFIED | Working, preserve it |
| Email invoice | PDF, optional photo links (30-day signed URLs), optional JPEG attachments under about 5 MB. CC supported. | VERIFIED | Working, preserve it |
| Mark paid by hand | Method, reference, and date. Methods include Check, Venmo, Zelle, Cash, ACH, Card, Card (Stripe), Other. | VERIFIED | Working, preserve it |
| Card link | Stable `/pay/<invoice id>`. Each visit asks `pay-invoice` for a Checkout URL. Fee is a separate Stripe line, default 3%. | VERIFIED | Working, preserve it |
| Stripe webhook | Verifies the Stripe signature, then marks the invoice paid and notifies the admin bell. | VERIFIED deployed function is the older build; 12 invoices already paid this way | Working, could improve |
| Bounced badge on paid invoices | `invSentLabel` and `emailDeliveryCue` show Bounced from the latest `email_events` row. They do not look at invoice status. Live data: 2 bounced invoice events, both on invoices that are now Paid. | VERIFIED | Unfinished or unreliable |
| Bounced count | Home counts every `email_events` row with a bounce or complaint. It does not collapse repeats, and it does not drop invoices that were later paid or resent successfully. Live problem-event count is 2, both on paid invoices, so Home still has a bounce item after those invoices were paid. | VERIFIED | Unfinished or unreliable |
| Payment reminders | Overdue appears on Home after 30 days. No automatic reminder email. | VERIFIED | Missing and needed |
| Public invoice page | Clients get a PDF by email and a pay link. There is no tokenized invoice view like the estimate page. | VERIFIED | Working, could improve |

### 2.7 Subcontractors and sub pay

| Item | Detail | Evidence | Status |
| --- | --- | --- | --- |
| Sub list | Add, edit, deactivate, delete. Invite link. Link Accounts for a login that registered without the invite. | VERIFIED | Working, preserve it |
| Reports | Month picker. Owed to subs, paid to subs, client paid on those jobs, profit. Payout ledger with job links. Upcoming visits listed apart from the balance. | VERIFIED | Working, could improve |
| Sub sees own pay | Sub portal shows Owed and Paid from `sub_pay`. That is the sub’s own rate, not the client price. | VERIFIED `sub_jobs` columns | Working, preserve it |
| Sub must not see client money | `sub_jobs` has no `client_price`. Estimates, invoices, invoice items, customers, and recurring plans are admin-only. Cost-request view shows the sub’s submitted cost, not a client price. | VERIFIED view definitions and policies | Working, preserve it |

Live totals: 8 subcontractors, 14 payouts, 154 payout-job links.

### 2.8 Sub portal

| Item | Detail | Evidence | Status |
| --- | --- | --- | --- |
| My Jobs | Assigned jobs only, via `sub_jobs`. This Week, All Upcoming, Done. Accept before opening. Start and Complete through `sub_set_job_status`. | VERIFIED | Working, could improve |
| Quote requests | Sub submits a cost and notes. Office sees the request on Estimates. | VERIFIED | Working, preserve it |
| Photos | Before, After, Other. Browser resizes to JPEG. Sub upload notifies the office. | VERIFIED | Working, could improve |
| Site report | Irrigation, Turf/Lawn, Cleanup, Overall: Good / Watch / Problem, plus notes. | VERIFIED | Working, could improve |
| Messages | Per-job thread, optional photo. Message photos are uploaded without the JPEG resize. | VERIFIED | Working, could improve |
| Language and layout | English. Same visual system as the office app. One tab, My Jobs. | VERIFIED | Working, could improve |
| Spanish, voice, video, WhatsApp job links | Not present. | VERIFIED | Missing and needed |

### 2.9 Notifications

| Item | Detail | Evidence | Status |
| --- | --- | --- | --- |
| Bell | Last 30 notifications, mark read, deep link by type. | VERIFIED | Working, preserve it |
| Web push | Service worker shows the notice. Click focuses the app or opens `/?notif=`. | VERIFIED | Working, could improve |
| Admin devices | 6 admin subscriptions, newest 6 Oct 2026. | VERIFIED | Unfinished or unreliable |
| Sub devices | 3 sub subscriptions, newest 23 Oct 2026. | VERIFIED | Working, could improve |
| Push banner | Asks to enable notifications. | VERIFIED | Working, could improve |
| SMS | `trigger_send_sms` exists and points at a `send-sms` function with a placeholder bearer string. No `send-sms` function is deployed. No trigger calls it. | VERIFIED | Unfinished or unreliable |

## 3. Known weekly QA issues

| Report | What the code does | Evidence | Status |
| --- | --- | --- | --- |
| Nav lacks Subs and Reports | Tab bar is Home, Jobs, Calendar, Clients, Estimates, Invoices. Subs and Reports are in More. | VERIFIED | Working, could improve |
| `/activity`, `/notifications`, `/plans`, `/payouts` render Home | Those path heads are not in `PATH_VIEW`, so the page becomes `dashboard`. Activity is an overlay, not a route. Notifications are the bell panel. Payouts live on Reports. There is no Plans screen; maintenance is `/maintenance`. | VERIFIED | Unfinished or unreliable |
| Stray Choose File on Home | Unhidden `#job-message-file`. | VERIFIED | Unfinished or unreliable |
| Paid invoices still show Bounced | Badge follows the latest email event, including after payment. | VERIFIED | Unfinished or unreliable |
| Bounced count is off | Count is raw problem events, including paid invoices and without a “later send succeeded” rule. | VERIFIED | Unfinished or unreliable |

## 4. Automated workflows

| Workflow | Trigger | What happens | Evidence | Status |
| --- | --- | --- | --- | --- |
| Create recurring visits | `pg_cron` `generate-recurring-jobs`, `0 12 * * 5` (Friday 12:00 UTC) | `process_recurring_services()` inserts due visits and advances `next_run_date`. Last success 25 Dec 2026 12:00 UTC. | VERIFIED | Working, preserve it |
| Attention summary | `attention-summary`, `0 14 * * 1,5` (Monday and Friday 14:00 UTC) | Inserts one admin notification. In winter that is 7:00 AM Boise; in summer, 8:00 AM. Last success 28 Dec 2026. | VERIFIED | Working, could improve |
| Next-day reminder | Hourly `sumak-next-day-reminder` | At 18:00 Boise, calls `job-comms` action `reminder`. Hourly runs on 30 Dec 2026 succeeded. | VERIFIED schedule and run status; ASSUMING the function secret matches Vault | Working, preserve it |
| Evening recap | Hourly `sumak-daily-recap` | At 19:00 Boise, calls `job-comms` action `recap`. The recap text includes each job’s `sub_pay`. | VERIFIED | Working, preserve it |
| Job assigned, reassigned, rescheduled, cancelled | Admin save in the app | App calls `job-comms` `job_email`. Sub gets email and push. Client price is not selected. | VERIFIED | Working, preserve it |
| Sub accept, start, complete, photo | Sub action | App calls `job-comms` `status`. Office gets email and push. | VERIFIED | Working, preserve it |
| In-app notification | Insert on `notifications` | `send_push_on_notification` calls `send-push`. | VERIFIED trigger | Unfinished or unreliable |
| Estimate or invoice email | Admin Send | `send-email` → Resend → `record_outgoing_email`. | VERIFIED | Working, preserve it |
| Delivery tracking | Resend webhook | `resend-webhook` verifies the Svix signature and updates `email_events`. First bounce or complaint writes an admin notification. | VERIFIED function deployed, JWT off | Working, preserve it |
| Card payment | Stripe webhook | Deployed function marks the invoice paid through the 6-argument SQL function and writes an admin notification. | VERIFIED | Working, could improve |
| Office estimate-response email | Pull request #31, not on `main` | Would email only `office@sumaklawncare.com` after accept, decline, or change request, and after a card payment. | VERIFIED PR is open, mergeable, not merged, not deployed | Unfinished or unreliable |
| Photo bot upload | `office-upload-job-photo` | Shared-secret header. Can file a JPEG on a job or stage it in Photos to file. Rate limited. | VERIFIED deployed, JWT off | Working, preserve it |
| Disabled mail bot | `office-send-job-email` | Always 410. | VERIFIED | Working, preserve it |
| New user profile | Auth signup | `handle_new_user` / `link_invited_subcontractor`. | VERIFIED functions exist | Working, preserve it |
| Job field protection | Update on `jobs` | Trigger stops a sub from changing office fields. Subs change status only through `sub_set_job_status`. | VERIFIED | Working, preserve it |

Cron success means the SQL function returned. It does not prove that Resend or push delivered the reminder. That delivery check is ASSUMING.

`send_attention_summary` and `process_recurring_services` are `SECURITY DEFINER` and live grants still allow `anon` and `authenticated` to execute them. An anonymous caller who knows the project URL and anon key could insert jobs or admin notifications. The hardening SQL in the repo revokes that. It is not applied live.

## 5. API endpoints and RPC

### 5.1 Netlify

| Endpoint | Caller | Auth | Evidence | Status |
| --- | --- | --- | --- | --- |
| `GET /q/*` | Client browser, no login | Estimate token | VERIFIED | Working, preserve it |
| `GET /pay/:invoiceId` | Client browser, no login | Invoice UUID. Function uses the anon key to call `pay-invoice`. | VERIFIED | Working, preserve it |
| `GET /*` | Staff or sub browser | App login after the HTML loads | VERIFIED | Working, preserve it |

### 5.2 Edge Functions

| Function | Caller | Gateway JWT | Evidence | Status |
| --- | --- | --- | --- | --- |
| `send-email` | Signed-in admin; `job-comms` with the service role | On | VERIFIED deployed v13 | Working, preserve it |
| `job-comms` | Signed-in user, or cron with `x-cron-secret` | Off | VERIFIED deployed v8 | Working, preserve it |
| `send-push` | Database trigger, and admin test | On | VERIFIED deployed v14 is the older source | Unfinished or unreliable |
| `smooth-handler` | Signed-in admin | On | VERIFIED deployed v13 | Working, could improve |
| `pay-invoice` | Netlify `pay`, anon key | On | VERIFIED deployed v2 | Working, preserve it |
| `stripe-checkout` | Office app, to create a card link | On | VERIFIED deployed v7 | Working, preserve it |
| `stripe-webhook` | Stripe | Off | VERIFIED deployed v5, older than repo | Working, could improve |
| `resend-webhook` | Resend | Off | VERIFIED deployed v6 | Working, preserve it |
| `office-upload-job-photo` | Photo bot with upload secret | Off | VERIFIED deployed v6 | Working, preserve it |
| `office-send-job-email` | Nobody should call it | On | VERIFIED deployed v3, returns 410 | Working, preserve it |
| `notify-owner` | Proposed by PR #31 | Not deployed | VERIFIED absent from the function list | Unfinished or unreliable |
| `send-sms` | Referenced only by the unused SMS trigger stub | Not deployed | VERIFIED | Unfinished or unreliable |

Whether each function secret is present (`RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, VAPID pair, `CRON_SECRET`, `OFFICE_PHOTO_UPLOAD_SECRET`, `ANTHROPIC_API_KEY`) is ASSUMING. The features that depend on them have been used in production, which is indirect evidence only.

### 5.3 Database functions the app or public pages call

| Function | Who can execute it live | Caller | Evidence | Status |
| --- | --- | --- | --- | --- |
| `get_public_quote` | anon, authenticated | Public quote page | VERIFIED | Working, preserve it |
| `mark_quote_viewed` | anon, authenticated | Public quote page | VERIFIED | Working, preserve it |
| `respond_to_quote` | anon, authenticated | Public quote page | VERIFIED | Working, preserve it |
| `claim_subcontractor_invite` | anon, authenticated | App after login | VERIFIED | Working, preserve it |
| `sub_accept_job` | anon grant exists; function checks the linked sub | Sub portal | VERIFIED | Working, preserve it |
| `sub_set_job_status` | anon grant exists; function checks assignment | Sub portal | VERIFIED | Working, preserve it |
| `sub_save_site_report` | anon grant exists; function checks assignment | Sub portal | VERIFIED | Working, preserve it |
| `sub_submit_cost` | anon grant exists; function checks assignment | Sub quote request | VERIFIED | Working, preserve it |
| `is_admin`, `current_subcontractor_id`, `my_sub_id`, `job_assigned_to_me` | anon and authenticated | Policies and the app | VERIFIED | Working, could improve |
| `process_recurring_services` | anon and authenticated can execute | Friday cron | VERIFIED | Unfinished or unreliable |
| `send_attention_summary` | anon and authenticated can execute | Monday/Friday cron | VERIFIED | Unfinished or unreliable |
| `record_outgoing_email` | service role | `send-email` | VERIFIED | Working, preserve it |
| `apply_resend_event` | service role | `resend-webhook` | VERIFIED | Working, preserve it |
| `apply_stripe_invoice_payment` | service role; live args are the original 6 | Deployed `stripe-webhook` | VERIFIED | Working, could improve |
| `sumak_dispatch_if_boise_hour` | service role | Hourly cron | VERIFIED | Working, preserve it |

The security advisor lists 19 security-definer functions executable by `anon`. The public quote functions need that. The cron functions and several trigger functions do not. Several sub RPCs are granted to `anon` even though they check `current_subcontractor_id()`. An anonymous call should fail that check. The extra grant is still wider than the app needs.

PostgREST table access is the rest of the API. The admin app reads and writes office tables directly. The sub app reads `sub_jobs` and `sub_cost_requests`, and writes photos, messages, notifications, and its own push subscription.

## 6. Database

Live public tables, all with row security on:

| Table | Role | Live rows (approx.) |
| --- | --- | --- |
| `customers` | Clients | 69 |
| `properties` | Client addresses | 92 |
| `subcontractors` | Subs | 8 |
| `profiles` | Login role and sub link | 5 |
| `jobs` | Work orders | 526 |
| `job_photos` | Photo rows; `kind` before/after/other | 204 |
| `pending_job_photos` | Photos waiting for office filing | 0 |
| `photo_upload_attempts` | Upload rate limit | 9 |
| `estimates` / `estimate_items` | Quotes, including cost and margin on items | 26 / 55 |
| `invoices` / `invoice_items` | Bills, Stripe fields, photo flags | 160 / 372 |
| `recurring_services` | Maintenance plans | 23 |
| `services` | Price list | 1 |
| `cost_requests` | Sub quote requests | 7 |
| `sub_payments` / `sub_payment_jobs` | Payout ledger | 14 / 154 |
| `notifications` | Bell | 1020 |
| `push_subscriptions` | Browser push endpoints | 9 |
| `job_messages` | Job thread | 1 |
| `comms_dispatches` | Reminder/recap once-per-day lock | 134 |
| `email_events` | Resend delivery | 171 |
| `activity_log` | Office history | 540 |

Views: `admin_jobs` (admin, security definer, and it omits `site_report`), `sub_jobs` (assigned jobs, no client price), `sub_cost_requests` (that sub’s requests, including customer name and the sub’s submitted cost).

Relationships that matter:

- A client has properties, estimates, jobs, invoices, recurring plans, and cost requests.
- A job may point at a client, a sub, an estimate, and a recurring plan.
- An invoice may point at a client, a job, and an estimate. Invoice lines may point at a job. The duplicate-invoice guard looks at those job ids.
- A payout points at a sub and at jobs through `sub_payment_jobs`.
- Photos and messages point at a job.
- Email events may point at an invoice, estimate, or job.

`quote_action_buckets` is in the repo hardening SQL and is not in the live database.

There is no table for leads, materials, callbacks, checklist templates, videos, voice notes, share links, campaigns, or communication preferences.

Performance advisor: 23 foreign keys have no covering index. At the current row counts this is unlikely to be the daily bottleneck. It will matter if photo and message volume grows.

## 7. Authentication, row security, and what a sub can see

| Rule | Live behavior | Evidence | Status |
| --- | --- | --- | --- |
| Admin | `is_admin()` policies allow all office tables. | VERIFIED | Working, preserve it |
| Sub jobs | Direct `jobs` select is admin-only. Sub reads `sub_jobs`. | VERIFIED | Working, preserve it |
| Sub sees | Own jobs, address, scope, notes, schedule, status, own `sub_pay`, payment status of that pay, customer name, site report, photos on assigned jobs, messages on assigned jobs, own quote requests, own notifications. | VERIFIED | Working, preserve it |
| Sub does not see | Client price, estimate totals, invoice totals, margins, other subs’ jobs, other clients, payouts of other subs, email events, pending photo queue. | VERIFIED policies and view columns | Working, preserve it |
| Sub writes | Accept, start, complete, site report, photos on assigned jobs, messages, quote cost, activity insert, notification insert to admin or self. | VERIFIED | Working, preserve it |
| Storage | `job-photos` policy: admin, or the sub assigned to the job id in the object path. Pending files use `pending/<id>.jpg`, which that job-id check does not open. | VERIFIED | Working, preserve it |
| `comms_dispatches` and `photo_upload_attempts` | RLS on, no policies. Intended: service role only. | VERIFIED advisor | Working, preserve it |
| Grants | Authenticated still has TRUNCATE, TRIGGER, and REFERENCES on office tables. RLS does not apply to TRUNCATE. Hardening SQL revokes those grants. Live grants were not revoked. | VERIFIED | Unfinished or unreliable |
| `sub_jobs` grants | Authenticated has INSERT, UPDATE, DELETE, TRUNCATE on the view, while the repo SQL grants SELECT only. | VERIFIED | Unfinished or unreliable |
| Security-definer views | Advisor flags `admin_jobs`, `sub_jobs`, and `sub_cost_requests`. The sub views are definer on purpose, so the view owner can read tables the sub cannot. `admin_jobs` was supposed to become security invoker. | VERIFIED | Working, could improve |

Hard rule for later work: a sub must never receive client prices, margins, or extended cost. Current `sub_jobs` follows that for client price. The sub portal does show the sub’s own pay. Any new field screen should keep client money off the payload, including PDFs, emails, and WhatsApp links.

## 8. Media and photo storage

| Item | Detail | Evidence | Status |
| --- | --- | --- | --- |
| `job-photos` | Private. No bucket file-size limit. No MIME allow-list. 209 objects, 1,016,794,775 bytes. Average about 4.9 MB. Largest about 11.7 MB. | VERIFIED | Working, could improve |
| `invoice-pdfs` | Public bucket, 5 MB limit, PDF only. 35 objects, about 5.3 MB. | VERIFIED | Working, could improve |
| `public-assets` | Public, 5 MB, png/jpeg/webp. 1 object. | VERIFIED | Working, preserve it |
| Browser job upload | Resizes to JPEG, long edge about 1600, quality about 80, then stores the path as a public-style URL. Display uses a signed URL parsed back out of that stored URL. | VERIFIED | Working, could improve |
| Message photo | Uploads the original file. No resize. | VERIFIED | Working, could improve |
| Invoice email photos | Signed links last 30 days. Optional JPEG attachments. PDF photo pages cap at 8. | VERIFIED | Working, preserve it |
| Bot upload | JPEG only, already resized, 12 MB cap, shared secret, rate limit. | VERIFIED | Working, preserve it |
| Camera | File input `accept="image/*"`. No `capture=` attribute. Live policy allows camera for this origin. | VERIFIED | Working, could improve |
| Video, audio, EXIF, GPS | No video or audio accept. No stored capture time or location beyond `created_at`. Geolocation is blocked by header. | VERIFIED | Missing and needed |
| Offline retry | Failed upload toasts an error. Nothing is queued. | VERIFIED | Missing and needed |

### Storage cost at the sizes in the plan

Official Supabase Storage price, docs updated 6 Nov 2026: Pro and Team include 100 GB, then $0.0213 per GB-month. Free includes 1 GB. The organization plan for this project was not visible in this audit (ASSUMING).

Current job-photo storage is already about 1.02 GB, before video.

If the project is on Pro or Team, 50 GB, 100 GB, 250 GB, and 500 GB of file storage stay inside or near the included 100 GB until usage passes 100 GB:

| Accumulated media | Overage above 100 GB included | Monthly storage overage at $0.0213/GB |
| --- | --- | --- |
| 50 GB | 0 | $0 |
| 100 GB | 0 | $0 |
| 250 GB | 150 GB | about $3.20 |
| 500 GB | 400 GB | about $8.52 |

If the organization is still on Free, the project is already over the 1 GB file quota. That billing state is ASSUMING.

These figures are storage only. Egress, image transforms, and database disk are separate. Video will dominate. A 1-minute phone video is often tens to hundreds of MB, so 500 GB is a video problem more than a photo problem. Keep originals, and add compressed previews, rather than deleting footage. Supabase Storage can hold this at the sizes above without a new vendor. Revisit Cloudflare R2 only if egress or video volume makes the Supabase bill or the 12 MB-style limits painful. R2 was not priced in this audit.

Do not buy CompanyCam only to get storage. The missing pieces are workflow, not a bucket.

## 9. Backups

| Item | Evidence | Status |
| --- | --- | --- |
| Backup script, dump, or restore notes in the repo | None found | VERIFIED | Missing and needed |
| Supabase automatic backups | Depend on the organization plan. Not visible from the repo. | ASSUMING | Unfinished or unreliable |
| Storage object backup | No second copy of `job-photos` is defined in the repo. | VERIFIED repo; ASSUMING no dashboard backup | Missing and needed |
| Point-in-time recovery | Plan feature, not confirmed. | ASSUMING | Unfinished or unreliable |

Before any migration, take a database dump and a storage listing. The handoff describes that step. This audit did not create a dump, because a dump is a production read that also copies customer data off the project.

## 10. Mobile and PWA

| Item | Detail | Evidence | Status |
| --- | --- | --- | --- |
| Manifest | Inline data-URI manifest. Name Sumak Ops, standalone, portrait. Icon is a remote SVG. | VERIFIED | Working, could improve |
| Apple install tags | `apple-mobile-web-app-capable`, title, black-translucent status bar, apple touch icon. | VERIFIED | Working, preserve it |
| iPhone safe areas | Standalone class, solid bars, 44px targets, 16px inputs. | VERIFIED | Working, preserve it |
| Service worker | `/sw.js`, cache `sumak-ops-shell-v7`. Network-first for navigations, with cached shell fallback. Push and notification click. | VERIFIED live `/sw.js` returns 200 | Working, could improve |
| Offline app | A previously opened shell can reload offline. Data, photos, and sends need the network. | VERIFIED | Working, could improve |
| Install prompt | No custom install button. iPhone install is Share → Add to Home Screen. | VERIFIED absence | Working, could improve |
| Camera | Allowed for this origin. Picker uses `image/*`. | VERIFIED | Working, could improve |
| Microphone | Live policy `microphone=()`. Voice notes cannot work until that header changes. | VERIFIED | Missing and needed |
| Layout | Phone shell maxes at 430px. Desktop widens and can split list and detail. | VERIFIED | Working, preserve it |
| Pinch zoom | Viewport disables user scaling. | VERIFIED | Working, could improve |

## 11. Unfinished, stubbed, or dead

| Item | Evidence | Status |
| --- | --- | --- |
| `office-send-job-email` | 410 stub, kept on purpose | VERIFIED | Working, preserve it |
| `trigger_send_sms` / `send-sms` | Stub function, placeholder credential, no deployed sender, no trigger | VERIFIED | Unfinished or unreliable |
| `smooth-handler` entry name `ai-estiamte.ts` | Deployed path still uses the old filename | VERIFIED | Working, could improve |
| PR #31 owner alerts | Open, not merged, SQL and `notify-owner` not live | VERIFIED | Unfinished or unreliable |
| PR #10 Monday-summary draft | Still open as a draft. Live cron now has `attention-summary`, and subs can change status through an RPC, so part of that draft is obsolete. The draft was not re-reviewed line by line. | VERIFIED PR state; remaining draft value ASSUMING | Unfinished or unreliable |
| Issues #6 and #7 | Still open. Optional-line selection and Mark as Sent later landed in the app. | VERIFIED | Working, could improve |
| Hardening SQL in repo | Merged in git, not applied live | VERIFIED | Unfinished or unreliable |
| Repo `send-push` and `stripe-webhook` | Newer than the deployed copies | VERIFIED | Unfinished or unreliable |
| `--gold` | Site-report Watch uses `var(--gold)`. The live stylesheet defines `--amber`, and this audit did not find a `--gold` definition. | VERIFIED search of `index.html` | Unfinished or unreliable |
| Materials, leads, campaigns, review requests, opt-out | No tables or screens | VERIFIED | Missing and needed |
| Changelog | None existed before this audit | VERIFIED | Missing and needed |

## 12. Dependencies and fragile points

```
Browser (admin or sub)
  -> Netlify index.html + sw.js
  -> Supabase Auth, Postgres, Storage, Realtime
  -> Edge: send-email, job-comms, send-push, smooth-handler, stripe-checkout

Client browser
  -> Netlify public-quote -> RPC get_public_quote / mark_quote_viewed / respond_to_quote
  -> Netlify pay -> Edge pay-invoice -> Stripe Checkout
  -> Stripe webhook -> apply_stripe_invoice_payment

Resend
  -> send-email
  -> resend-webhook -> email_events

pg_cron
  -> process_recurring_services
  -> send_attention_summary -> notifications -> send-push
  -> sumak_dispatch_if_boise_hour -> job-comms -> Resend + web push

Photo bot
  -> office-upload-job-photo -> job-photos bucket
```

Fragile points:

1. Git merge is not a database deploy. Several merged SQL files are not live.
2. Function deploy order matters. The repo Stripe webhook and the live SQL function disagree on arguments.
3. Push depends on a credential embedded in `trigger_send_push`, on an old `send-push` build, and on admin devices last registered in October.
4. Reminder cron depends on Vault `cron_secret` matching the function secret `CRON_SECRET`. The hourly SQL runs succeed. Mail delivery was not re-tested here.
5. Photo rows store a public URL shape for a private bucket. Display works only because the app extracts the path and signs it. Any new reader that opens the stored URL directly will fail, or worse, would expose files if the bucket were ever made public.
6. `job-photos` has no size or MIME limit. One phone video can be larger than the current average photo.
7. The whole UI is one HTML file. A syntax error takes down office, sub, and the in-app quote fallback together. The Netlify quote function still serves `/q/` if the HTML app fails.
8. CDN scripts: supabase-js, html2pdf, Google Fonts, Lucide icons. A CDN outage breaks login or PDFs.
9. Attention summary and “stale estimate” both use created date, not sent date.
10. No staging environment and no CI. A bad `main` deploy is the production deploy. ASSUMING Netlify publishes `main` automatically, which matches the project’s history of merging to `main`.

## 13. Gap analysis for the 2027 plan

Difficulty is relative to this codebase: Small is a contained screen or SQL change; Medium touches schema, storage, and the sub portal; Large adds a new workflow and needs a field test.

### (a) Photo and video documentation

**Already reusable.** Private `job-photos` bucket, assigned-sub storage policy, before/after/other kinds, captions column, browser JPEG resize, signed URLs, invoice photo pages, Photos to file queue, bot upload, site report.

**Missing.** During and Problem kinds. Notes beyond a caption. Annotations. Before/after comparison view. Inspection PDF that is not an invoice. Secure share links for one photo or a set. Video upload and playback. Compressed video previews that keep the original. Capture timestamp and authorized location. Offline retry. EXIF handling. A storage size limit.

**Sketch.** Add `during` and `problem` to the kind check. Store `taken_at`, optional lat/lng only after the owner approves location, and a note. Keep originals. For video, accept mp4/mov, store the original, and generate a smaller preview later. Add a share-token table that returns a short-lived signed URL and never includes prices. Build the inspection PDF from the same photo helper the invoice already uses. Queue failed uploads in IndexedDB and retry when the phone is online. Raise the Permissions-Policy only for the features that need it.

**Difficulty.** Large.  
**Risk.** High if video is stored uncompressed with no quota, or if a share link is guessable. Medium if the first release is photos, notes, and retry only. Sub access must stay limited to assigned jobs.

**Cost.** Storage at the plan sizes fits the current Supabase overage price if the org is on Pro. No new subscription is required for a photo-first release.

### (b) Spanish field view for Alejandro

**Already reusable.** Sub login, assigned-job filter, address and maps link, scope, reference photos, Start, photo upload, site report, Complete, invite links, PWA shell, push.

**Missing.** Spanish copy. A screen with a few large actions and almost no navigation. Voice notes. Video. A WhatsApp-ready job link that does not require teaching the full portal. Persistent session behavior tested on his phone. Microphone permission. Offline capture.

**Sketch.** After login, if the profile is flagged for the field view, show only that sub’s open jobs. Each job: address, Directions, scope, photos, Start, Photo, Video, Voice note, Report a problem, Submit. Spanish labels, large buttons, a confirmation after each action. Submit means “submitted for review”, not Completed. A job link can open that job after the existing login. Do not put a long-lived secret in a WhatsApp URL. The link identifies the job; the session identifies Alejandro. Hide Owed, Paid, client price, and quote-cost tools from this view. Teach the path on his phone before adding more buttons.

**Difficulty.** Medium for the Spanish shell on top of current job actions. Large once video, voice, and offline retry are included.  
**Risk.** High if a job link bypasses login or if the field view reuses admin job queries. Medium if it reads `sub_jobs` only. `Permissions-Policy` must allow microphone before voice notes. Camera already works through the file picker.

### (c) Quality-control statuses

**Already reusable.** Pending, In Progress, Completed. Sub accept. Site report with Problem. Office notification on complete and on photo upload. Required-looking photo buttons, but photos are not required to complete.

**Missing.** Assigned, Submitted for review, Corrections required, Approved. A rule that blocks submit without required photos, checklist, or notes. Owner notice on submit, problem, or missing docs. A correction request and a record that it was resolved. Owner approval as the step that means the job is done for billing.

**Sketch.** Keep the current status values so existing jobs, cron, invoices, and the sub portal keep working. Add `review_status` (or equivalent) rather than renaming Completed on day one. Sub Complete becomes Submit for review. Owner Approve sets the job Completed and eligible to invoice. Corrections required returns the job to the sub with a note. Checklist items can start from the existing site-report categories. Notify the owner through the bell, push, and the office email from PR #31’s pattern.

**Difficulty.** Medium.  
**Risk.** High if Completed is renamed in place. Invoices, reports, cron, and “jobs needing invoice” all key off `status = 'Completed'`. Preserve that meaning until billing is deliberately moved.

### (d) Sales and CRM

**Already reusable.** Clients, contacts, estimates, public accept link, view counts, Mark as Sent, multi-recipient email, recurring plans, invoices, overdue attention, Resend delivery status, optional AI line items. Quo and QuoteIQ are outside this repo. This audit did not read those accounts.

**Missing.** Lead intake and source. Follow-up tasks and sequences. A booking page. Seasonal irrigation campaigns. Contract documents beyond a recurring plan. Automatic payment reminders. Review requests. Marketing opt-out. A written comparison with QuoteIQ.

**Sketch.** Do not replace QuoteIQ until the current estimate, accept, invoice, and pay flows have a quiet season of use. First add a lead flag or a simple leads list that converts into the existing client and estimate records. Add a follow-up date on Sent estimates. Send payment reminders only for unpaid invoices, with an opt-out on the client record. Irrigation campaigns can be a saved recipient list plus the existing estimate email, not a new mail system. Review requests should go only to paid clients who have not opted out.

**Difficulty.** Medium for follow-ups, reminders, and opt-out. Large for a QuoteIQ replacement.  
**Risk.** High if automated mail sends without an opt-out or sends to the wrong client. Medium if every new message stays behind an admin review at first. Existing `send-email` and `email_events` should stay the mail path.

### (e) Financial dashboard

**Already reusable.** Reports screen: owed, paid to subs, client paid, profit, margin, unbilled completed jobs, unpaid aging. Job profit is client price minus sub pay. Invoice payment method and Stripe fee are stored. Recurring plans store client price and sub pay.

**Missing.** Materials cost. Gross profit after materials. Recurring revenue. Estimate conversion. Client retention. Callback count. A/R is only partly there (unpaid invoices and aging). No accounting export.

**Sketch.** Keep Reports. Add materials as office-only lines on a job, never on `sub_jobs`. Gross profit = client price − sub pay − materials. Recurring revenue = active plans times their period price, shown apart from cash collected. Conversion = approved estimates / sent estimates, using `sent_at`. Retention = clients with a completed job in the period who also had one in the prior period. Callbacks need the QC correction record from (c). Export CSV for the accountant. Do not treat this screen as the tax ledger.

**Difficulty.** Medium.  
**Risk.** Medium. The profit number today ignores materials, so it overstates margin. Subs must not gain a reports route. Any new view needs the same admin-only policy as invoices.

## 14. Subscriptions

The plan asks which subscriptions are necessary. This audit can see the software the app calls. It cannot see the invoices.

| Service | Role in Sumak Ops | Evidence | Note |
| --- | --- | --- | --- |
| Netlify | Hosts the site and the two public functions | VERIFIED live site | Keep |
| Supabase | Database, auth, storage, functions, cron | VERIFIED | Keep. Confirm the plan before adding video. |
| Resend | Office and sub email | VERIFIED code and deployed functions | Keep |
| Stripe | Card checkout | VERIFIED | Keep |
| Anthropic | Optional estimate line items | VERIFIED function; secret ASSUMING | Keep only if the office still uses Generate Line Items |
| CompanyCam | Not integrated | VERIFIED absence | Do not buy yet. Build the photo workflow first. |
| QuoteIQ | Not integrated | VERIFIED absence in repo | ASSUMING it is still used outside the app. Do not cancel it from this audit. |
| Quo | Not integrated | VERIFIED absence in repo | ASSUMING it remains the phone and text system. |
| Grok, Claude, ChatGPT | Development and operations help | ASSUMING from the owner’s plan | Not app runtime dependencies |

No purchase is required to start the 2027 work. The first money decision is confirming the Supabase plan, because file storage is already about 1 GB and video will grow it. Current prices for Netlify, Resend, Stripe, QuoteIQ, and Quo were not re-checked against invoices.

## 15. Suggested 30 / 60 / 90 day order

This is a sequence, not a calendar promise. Each step should be a branch and a pull request. Production SQL and function deploys wait for owner approval, a backup, and a rollback note.

**First: preserve and make the current app trustworthy**

- Apply the already-merged hardening SQL only after a backup, and only together with the matching function deploys. Rotate the service-role credential after the push trigger no longer stores it.
- Review and merge PR #31, then run its SQL and deploy `notify-owner` and the new `send-push`. Re-enable admin notifications on the owner’s phone.
- Fix the QA defects: hide the stray file input, route or retire the dead paths, put Subs and Reports where the owner looks, and stop showing Bounced on a paid invoice after a later successful send.
- Write down the backup and restore steps. Add a staging project or branch before the next schema change.

**Second: field use**

- Spanish field view for assigned jobs, directions, scope, photos, start, problem, submit.
- Photo notes, during/problem kinds, and upload retry.
- QC statuses that do not rename Completed until billing is ready.
- Test with Alejandro on his phone, including Add to Home Screen.

**Third: documentation and money**

- Before/after view, inspection PDF, share links.
- Video originals plus compressed previews, after the storage plan is confirmed.
- Payment reminders and estimate follow-ups, with opt-out.
- Materials on the office job, then gross profit, conversion, and callbacks.

**Later, not now**

- Employee onboarding, training, extra crews, equipment rental, trailer reservations, deposits, checkout inspections, maintenance records, rental profit.

## 16. What this audit did not verify

- A signed-in session on the live site.
- That each function secret is set.
- Resend, Stripe, and push delivery on the day of the audit.
- The Supabase billing plan and whether backups are enabled.
- Netlify deploy settings and environment variables.
- QuoteIQ, Quo, and mailbox contents.
- Whether public Auth signup is disabled.
- The contents of PR #10 beyond its open draft state.

## 17. Questions for the owner

1. Should the already-merged security hardening be applied to production after a backup, including rotation of the service-role credential that is still stored in the push trigger?
2. Should PR #31 be merged and deployed so estimate responses and card payments email the office?
3. Is a separate Supabase project acceptable for staging, or should staging wait for a paid branch?
4. Is QuoteIQ still the system of record for any estimates, or do all current quotes already live in Sumak Ops?
5. Should Alejandro’s first field view hide his pay totals, or keep Owed and Paid as they are today?
6. May job photos record location, and only after he agrees on the phone?
7. Should paid invoices keep a quiet bounce history on the invoice detail, while Home and the list badge clear?
8. Draft PR #10 is still open. Close it, or should someone re-check which of its notes are still true?
