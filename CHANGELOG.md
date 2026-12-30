# Changelog

All notable changes to Sumak Ops are recorded here. Dates are the commit dates on `main`.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). This file was seeded on 30 December 2026 from git history and merged pull requests. Earlier work that landed only in the database, and never in git, is not listed.

## [Unreleased]

### Added

- Audit and handoff documents for the 2027 plan: `docs/AUDIT-2027.md` and `docs/CLAUDE-HANDOFF.md`.

### Pending, not merged

- Pull request #31: email the office when a client responds to an estimate, and when a card payment is recorded. Not deployed.
- Pull request #10: October draft about the Monday summary, SQL-editor job edits, and duplicate visits. Still open. Later merges already restored the attention-summary cron and sub status changes.

## [2026-12-05]

### Changed

- Client documents use the business phone, and a short invoice footer stays on page one. Pull request #30.

## [2026-12-04]

### Added

- Before and After pages on the invoice PDF. Pull request #29.
- Before and after job photos can be attached to invoice emails. Photos have a kind. Unfiled photos wait in Photos to file. Pull request #26.

### Fixed

- Job-photo uploads store the JPEG without loading a remote image decoder. Pull request #28.
- The upload function loads the image decoder only after the upload secret matches. Pull request #27.

## [2026-11-06]

### Fixed

- Invoice and estimate sends no longer fail silently. Card links stay usable after the Stripe Checkout URL expires. Pull request #25.

## [2026-10-28]

### Security

- Access, payments, and the staff page were hardened in the repository. Pull request #24. The matching SQL still has to be confirmed on the live database before anyone treats production as hardened.

## [2026-10-27]

### Added

- Clients can pay an invoice by card through Stripe Checkout. Pull request #23.

## [2026-10-25]

### Changed

- Invoice addresses prefill, and job photos are easier to use on iPhone. Pull request #22.

## [2026-10-24]

### Added

- Invoice, estimate, and job emails record delivery, opens, bounces, and complaints. Pull request #21.
- Subs can be emailed and pushed when a job changes. Each job has a message thread. Pull request #17.
- The app uses the replacement VAPID public key. Pull request #18.

### Fixed

- iPhone status bar and home indicator stay solid. Pull request #20.
- iPhone home-screen header and tab bar stay inside the safe areas. Pull request #19.

## [2026-10-23]

### Added

- Clients can approve an estimate from the email link. Pull request #13.
- Mark as Paid records the method, reference, and date. Pull request #14.

### Security

- Subcontractor access is limited to that sub’s jobs and pay. Pull request #15.
- Sub views are dropped and recreated so column order stays valid. Pull request #16.

## [2026-10-13]

### Fixed

- Sub pay reports keep owed, paid, and client collections consistent. Pull request #12.

## [2026-10-12]

### Added

- An assigned sub can start and complete their own job. Pull request #11.
- A job cannot be invoiced twice. Clients can be merged. Visit regeneration and invoice CC were added. Pull request #9.

## [2026-10-09]

### Added

- Estimates and invoices can be sent to several recipients. Optional estimate lines can be left out of the total. Estimates can be marked sent. Pull request #8.

### Fixed

- Send-to, biweekly visits, invoice price, the sent log, and deep links. Pull request #5.
- The phone tab bar stays pinned to the bottom of the screen. Pull request #4.

## [2026-10-07]

### Changed

- The desktop shell is wider, and navigation is labeled. Pull request #3.

## [2026-10-06]

### Fixed

- Invoice details open even if line items fail. Unpaid invoices can be audited. Pull request #2.

### Added

- Initial Netlify commit of Sumak Ops.

## [2026-10-05]

### Fixed

- Money totals, routes, Boise dates, and list safety. Pull request #1.
