import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PDF_PHOTO_MAX, planInvoicePhotoPages } from '../supabase/functions/_shared/pdf-photos.js';

function photo(id, kind, bytes, address) {
  return { id, kind, bytes, address };
}

test('photo pages are Before, then After, then Other, two photos per page', () => {
  const plan = planInvoicePhotoPages([
    photo('o', 'other', 100, '100 Test Lane'),
    photo('a2', 'after', 100, '100 Test Lane'),
    photo('b2', 'before', 100, '100 Test Lane'),
    photo('b1', 'before', 100, '100 Test Lane'),
    photo('b3', 'before', 100, '100 Test Lane'),
    photo('a1', 'after', 100, '100 Test Lane'),
  ]);
  assert.deepEqual(plan.pages.map((page) => page.heading), ['Before', 'Before', 'After', 'Other']);
  assert.deepEqual(plan.pages[0].photos.map((item) => item.id), ['b2', 'b1']);
  assert.deepEqual(plan.pages[1].photos.map((item) => item.id), ['b3']);
  assert.equal(plan.pages[0].photos.length, 2);
  assert.equal(plan.pages[1].photos.length, 1);
  assert.equal(plan.pages.every((page) => page.address === '100 Test Lane'), true);
  assert.equal(plan.dropped.length, 0);
});

test('a different address gets its own page, and the count and byte caps drop the rest', () => {
  const photos = [];
  for (let i = 0; i < PDF_PHOTO_MAX + 2; i++) photos.push(photo(`b${i}`, 'before', 100, '100 Test Lane'));
  photos.push(photo('other-yard', 'before', 100, '200 Other Road'));
  const capped = planInvoicePhotoPages(photos);
  assert.equal(capped.kept.length, PDF_PHOTO_MAX);
  assert.equal(capped.dropped.length, 3);
  assert.equal(capped.pages.some((page) => page.address === '200 Other Road'), false);

  const mixed = planInvoicePhotoPages([
    photo('here', 'after', 100, '100 Test Lane'),
    photo('there', 'after', 100, '200 Other Road'),
  ]);
  assert.equal(mixed.pages.length, 2);
  assert.deepEqual(mixed.pages.map((page) => page.address), ['100 Test Lane', '200 Other Road']);

  const budget = planInvoicePhotoPages([
    photo('huge', 'before', 2_000_000, '100 Test Lane'),
    photo('late', 'after', 100, '100 Test Lane'),
  ], { byteBudget: 500_000 });
  assert.deepEqual(budget.kept.map((item) => item.id), ['late']);
  assert.deepEqual(budget.dropped.map((item) => item.id), ['huge']);
});

test('a photo with no size is dropped, and the page plan has no price or sub fields', () => {
  const plan = planInvoicePhotoPages([
    { id: 'bad', kind: 'before', bytes: Number.POSITIVE_INFINITY, address: '100 Test Lane', sub_pay: 40, client_price: 120 },
    photo('ok', 'after', 50, '100 Test Lane'),
  ]);
  assert.deepEqual(plan.kept.map((item) => item.id), ['ok']);
  assert.equal(JSON.stringify(plan.pages).includes('sub_pay'), false);
  assert.equal(JSON.stringify(plan.pages).includes('client_price'), false);
  assert.deepEqual(Object.keys(plan.pages[0]).sort(), ['address', 'heading', 'kind', 'photos']);
});

test('client-facing phone numbers use the business line and send-email does not', () => {
  const files = ['index.html', 'netlify/functions/pay.js', 'netlify/functions/public-quote.js'];
  for (const file of files) {
    const text = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.equal(text.includes('208-695-7239'), false, file);
    assert.equal(text.includes('(208) 258-3256'), true, file);
  }
  const mailer = readFileSync(new URL('../supabase/functions/send-email/index.ts', import.meta.url), 'utf8');
  assert.equal(mailer.includes('208-695-7239'), false);
  assert.equal(mailer.includes('258-3256'), false);
});

test('the invoice PDF markup adds photo pages only from the attach choice and stays Sumak-only', () => {
  const app = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const fn = app.slice(app.indexOf('function invoicePhotoPagesHTML'), app.indexOf('async function blobToDataUrl'));
  assert.match(fn, /pdf-photo-page/);
  assert.match(fn, /SUMAK/);
  assert.equal(/sub_pay|subcontractor|client_price|margin/.test(fn), false);
  const pdf = app.slice(app.indexOf('async function invoicePdfBundle'), app.indexOf('async function blobToBase64'));
  assert.match(pdf, /invoiceAttachPhotos/);
  assert.match(pdf, /pdf-pack/);
  assert.match(pdf, /pdf-photo-page/);
  assert.match(pdf, /avoid:\['\.pdf-tail','tr'\]/);
  const mailer = readFileSync(new URL('../supabase/functions/send-email/index.ts', import.meta.url), 'utf8');
  assert.equal(mailer.includes('pdf-photos'), false);
});
