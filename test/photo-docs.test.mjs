import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  PHOTO_KINDS,
  assignPhotoFilenames,
  beforeAfterPairs,
  cleanPhotoCaption,
  groupPhotos,
  hashShareToken,
  orderedForEmail,
  publicShareView,
} from '../supabase/functions/_shared/photo-pack.js';
import { planInvoicePhotoPages } from '../supabase/functions/_shared/pdf-photos.js';
import { tokenFrom, renderShare } from '../netlify/functions/photo-share.js';

test('during and problem group apart, and before/after keep their place', () => {
  assert.deepEqual(PHOTO_KINDS, ['before', 'during', 'after', 'problem', 'other']);
  const groups = groupPhotos([
    { id: 'd', kind: 'during' },
    { id: 'b', kind: 'before' },
    { id: 'p', kind: 'problem' },
    { id: 'a', kind: 'after' },
    { id: 'o', kind: 'other' },
  ]);
  assert.deepEqual(groups.before.map((row) => row.id), ['b']);
  assert.deepEqual(groups.after.map((row) => row.id), ['a']);
  assert.deepEqual(orderedForEmail([
    { id: 'o', kind: 'other' },
    { id: 'a', kind: 'after' },
    { id: 'b', kind: 'before' },
    { id: 'p', kind: 'problem' },
    { id: 'd', kind: 'during' },
  ]).map((row) => row.id), ['b', 'd', 'a', 'p', 'o']);
});

test('invoice attachment names stay before/after/photo so live send-email still accepts them', () => {
  const named = assignPhotoFilenames([
    { id: '1', kind: 'before' },
    { id: '2', kind: 'during' },
    { id: '3', kind: 'after' },
    { id: '4', kind: 'problem' },
    { id: '5', kind: 'other' },
  ]);
  assert.deepEqual(named.map((row) => row.filename), [
    'before-1.jpg',
    'photo-1.jpg',
    'after-1.jpg',
    'photo-2.jpg',
    'photo-3.jpg',
  ]);
});

test('before and after pair by order, and captions stay short', () => {
  const pairs = beforeAfterPairs([
    { id: 'b1', kind: 'before' },
    { id: 'b2', kind: 'before' },
    { id: 'a1', kind: 'after' },
  ]);
  assert.equal(pairs.length, 2);
  assert.equal(pairs[0].before.id, 'b1');
  assert.equal(pairs[0].after.id, 'a1');
  assert.equal(pairs[1].after, null);
  assert.equal(cleanPhotoCaption('  Gate   open  '), 'Gate open');
  assert.equal(cleanPhotoCaption('x'.repeat(600)).length, 500);
});

test('invoice photo pages include During and Problem after the original kinds', () => {
  const plan = planInvoicePhotoPages([
    { id: 'p', kind: 'problem', bytes: 100, address: '100 Test Lane' },
    { id: 'd', kind: 'during', bytes: 100, address: '100 Test Lane' },
    { id: 'a', kind: 'after', bytes: 100, address: '100 Test Lane' },
    { id: 'b', kind: 'before', bytes: 100, address: '100 Test Lane' },
  ]);
  assert.deepEqual(plan.pages.map((page) => page.heading), ['Before', 'During', 'After', 'Problem']);
});

test('a public share view keeps SUMAK fields and drops money or sub fields', async () => {
  const token = 'A'.repeat(43);
  const hash = await hashShareToken(token);
  assert.equal(hash.length, 64);
  const view = publicShareView({
    scope: 'job',
    address: '100 Test Lane',
    job_number: 'SMK-1',
    job_date: '2026-12-31',
    client_price: 200,
    sub_pay: 40,
    photos: [{ id: '11111111-1111-4111-8111-111111111111', kind: 'before', caption: 'Front lawn', url: 'https://example.test/photo.jpg' }],
  });
  assert.equal(view.brand, 'SUMAK');
  assert.equal(view.address, '100 Test Lane');
  assert.equal(JSON.stringify(view).includes('client_price'), false);
  assert.equal(JSON.stringify(view).includes('sub_pay'), false);
  const blocked = publicShareView({
    photos: [{ url: 'https://example.test/photo.jpg?sub_pay=40' }],
  });
  assert.equal(blocked.expired, true);
});

test('the WhatsApp page is branded SUMAK and the token comes from /s/', () => {
  const token = 'B'.repeat(43);
  assert.equal(tokenFrom({ path: '/s/' + token }), token);
  const html = renderShare({
    address: '100 Test Lane',
    job_number: 'SMK-1',
    job_date: '2026-12-31',
    photos: [
      { kind: 'before', caption: 'Front', url: 'https://nrnnpprcshkgroghhbro.supabase.co/storage/v1/object/sign/job-photos/a.jpg' },
      { kind: 'after', caption: 'Done', url: 'https://nrnnpprcshkgroghhbro.supabase.co/storage/v1/object/sign/job-photos/b.jpg' },
    ],
  });
  assert.match(html, /SUMAK/);
  assert.match(html, /100 Test Lane/);
  assert.match(html, /Before and after/);
  assert.equal(/client_price|sub_pay|subcontractor|profit/i.test(html), false);
});

test('the migration is additive and the share page SQL omits money columns', () => {
  const sql = readFileSync(new URL('../sql/2026-12-31-photo-docs.sql', import.meta.url), 'utf8');
  assert.match(sql, /ADD COLUMN IF NOT EXISTS caption/);
  assert.match(sql, /kind IN \('before', 'during', 'after', 'problem', 'other'\)/);
  assert.match(sql, /file_size_limit = 20971520/);
  assert.equal(/DROP TABLE|DROP COLUMN|DELETE FROM public\.job_photos/i.test(sql), false);
  const payload = sql.slice(sql.indexOf('photo_share_payload'), sql.indexOf('Bucket size limit'));
  assert.equal(/client_price|sub_pay|subcontractor_id|customer_id/.test(payload), false);
  const app = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(app, /setupPhotoUpload\('\$\{j\.id\}','during'\)/);
  assert.match(app, /retryFailedPhotoUpload/);
  assert.match(app, /downloadInspectionPdf/);
  assert.match(app, /downloadInvoiceInspectionPdf/);
  assert.match(app, /Download inspection PDF/);
  assert.match(app, /shareJobPhotos/);
  assert.match(app, /PHOTO_SHARE_DEFAULT_DAYS\)\|\|30/);
  assert.match(app, /expires in 30 days/);
  assert.equal(app.includes('expires in 7 days'), false);
  const subJob = app.slice(app.indexOf('Job Photos'), app.indexOf('job-thread-card'));
  assert.match(subJob, /isAdmin\?`<button class="btn btn-red btn-full"/);
  assert.equal(sql.includes("interval '30 days'"), true);
  assert.match(sql, /Only the office can create photo share links/);
  const shareFn = readFileSync(new URL('../supabase/functions/photo-share/index.ts', import.meta.url), 'utf8');
  assert.match(shareFn, /Only the office can create a share link/);
  const inspection = app.slice(app.indexOf('async function downloadInspectionPdf'), app.indexOf('function jobPickLabel'));
  assert.equal(/job\.sub_pay|job\.client_price|j\.sub_pay|subcontractors/.test(inspection), false);
  assert.match(inspection, /photo-page-brand">SUMAK/);
});
