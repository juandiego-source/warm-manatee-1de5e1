import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { performPhotoUpload } from '../supabase/functions/office-upload-job-photo/logic.js';
import { acceptStoredJpeg } from '../supabase/functions/_shared/photo-image.js';
import {
  PHOTO_EMAIL_CAP,
  PHOTO_UPLOAD_MAX_BYTES,
  groupPhotos,
  planPhotoAttachments,
  reviewPhotoAttachments,
  uploadMode,
  uploadSecretMatches,
  rateLimitDecision,
} from '../supabase/functions/_shared/photo-pack.js';

const TINY_JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGf/9k=';
const JOB = '11111111-1111-4111-8111-111111111111';
const SECRET = 'test-upload-secret-value';

function deps(state) {
  return {
    async countAttempts(windowMs) {
      return windowMs > 60 * 1000 ? state.windowCount : state.burstCount;
    },
    async recordAttempt() {
      state.attempts += 1;
    },
    async compress(bytes) {
      state.compressed.push(bytes.length);
      return bytes;
    },
    async newId() {
      state.ids += 1;
      return `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${state.ids}`;
    },
    async jobById(id) {
      return state.jobs[id] || null;
    },
    async jobByNumber(label) {
      const hits = Object.values(state.jobs).filter((job) => job.job_number === label);
      return hits.length === 1 ? hits[0] : null;
    },
    async jobByAddress(label) {
      const hits = Object.values(state.jobs).filter((job) => job.address === label);
      return hits.length === 1 ? hits[0] : null;
    },
    async putObject(path, bytes) {
      state.objects.push({ path, bytes: bytes.length });
    },
    async removeObject(path) {
      state.removed.push(path);
    },
    publicUrl(path) {
      return `https://example.test/storage/v1/object/public/job-photos/${path}`;
    },
    async insertJobPhoto(row) {
      state.photos.push(row);
      return { id: 'photo-row' };
    },
    async insertPending(row) {
      state.pending.push(row);
    },
  };
}

test('existing photos with no kind stay in Other, and Before and After stay separate', () => {
  const groups = groupPhotos([
    { id: '1' },
    { id: '2', kind: 'before' },
    { id: '3', kind: 'AFTER' },
    { id: '4', kind: 'nope' },
  ]);
  assert.deepEqual(groups.before.map((row) => row.id), ['2']);
  assert.deepEqual(groups.after.map((row) => row.id), ['3']);
  assert.deepEqual(groups.other.map((row) => row.id), ['1', '4']);
});

test('photo files fill the email until the cap, then the rest stay linked', () => {
  const photos = [
    { id: 'b', kind: 'before', bytes: 400_000 },
    { id: 'huge', kind: 'after', bytes: 4_000_000 },
    { id: 'small', kind: 'after', bytes: 100_000 },
  ];
  const plan = planPhotoAttachments(photos, { pdfBytes: 200_000 });
  assert.deepEqual(plan.attached.map((row) => row.filename), ['before-1.jpg', 'after-1.jpg']);
  assert.equal(plan.attached[1].id, 'small');
  assert.deepEqual(plan.linked.map((row) => row.id), ['huge']);
  assert.ok(plan.usedBytes <= PHOTO_EMAIL_CAP);
});

test('a non-jpeg or an oversized invoice attachment is refused, and the pdf still counts', () => {
  const ok = reviewPhotoAttachments(
    [{ filename: 'before-1.jpg', content: TINY_JPEG }],
    { pdfBase64: TINY_JPEG },
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.attachments[0].filename, 'before-1.jpg');
  const png = reviewPhotoAttachments([{ filename: 'before-1.jpg', content: 'iVBORw0KGgo=' }]);
  assert.equal(png.ok, false);
  const named = reviewPhotoAttachments([{ filename: 'invoice.pdf', content: TINY_JPEG }]);
  assert.equal(named.ok, false);
  const over = reviewPhotoAttachments(
    [{ filename: 'before-1.jpg', content: TINY_JPEG }],
    { pdfBase64: 'A'.repeat(PHOTO_EMAIL_CAP) },
  );
  assert.equal(over.ok, false);
});

test('a work-order match waits for the office, and a plain job id files immediately', () => {
  assert.equal(uploadMode({ job_id: JOB, kind: 'before' }).mode, 'file');
  const staged = uploadMode({ job_id: JOB, match_via: 'work_order', match_label: 'SMK-1', stage: false });
  assert.equal(staged.mode, 'stage');
  assert.equal(staged.suggestedJobId, JOB);
  assert.equal(uploadMode({ stage: true }).mode, 'stage');
  assert.equal(uploadMode({}).error.includes('job_id'), true);
  assert.equal(rateLimitDecision({ windowCount: 30, burstCount: 0 }), 'limit');
  assert.equal(rateLimitDecision({ windowCount: 1, burstCount: 8 }), 'limit');
  assert.equal(rateLimitDecision({ windowCount: 1, burstCount: 1 }), 'allow');
});

test('the upload secret matches without treating a different length as equal', async () => {
  assert.equal(await uploadSecretMatches(SECRET, SECRET), true);
  assert.equal(await uploadSecretMatches('nope', SECRET), false);
  assert.equal(await uploadSecretMatches('', SECRET), false);
  assert.equal(await uploadSecretMatches(SECRET, ''), false);
});

test('staging stores a pending photo and does not file it on the job', async () => {
  const state = { windowCount: 0, burstCount: 0, attempts: 0, ids: 0, jobs: { [JOB]: { id: JOB, job_number: 'SMK-1', address: '1 Test Lane' } }, objects: [], photos: [], pending: [], removed: [], compressed: [] };
  const result = await performPhotoUpload({
    method: 'POST',
    headerSecret: SECRET,
    expectedSecret: SECRET,
    body: {
      stage: true,
      job_id: JOB,
      kind: 'after',
      match_via: 'work_order',
      match_label: 'SMK-1',
      image_base64: TINY_JPEG,
      source_note: 'from the sub mailbox',
    },
    deps: deps(state),
  });
  assert.equal(result.status, 200);
  assert.equal(result.payload.mode, 'staged');
  assert.equal(result.payload.suggested_job_id, JOB);
  assert.equal(state.photos.length, 0);
  assert.equal(state.pending.length, 1);
  assert.equal(state.pending[0].kind, 'after');
  assert.match(state.pending[0].storage_path, /^pending\/[0-9a-f-]+\.jpg$/);
  assert.equal(JSON.stringify(result.payload).includes('client_price'), false);
  assert.equal(JSON.stringify(result.payload).includes(SECRET), false);
});

test('a direct upload files one jpeg on the job', async () => {
  const state = { windowCount: 0, burstCount: 0, attempts: 0, ids: 0, jobs: { [JOB]: { id: JOB, job_number: 'SMK-1' } }, objects: [], photos: [], pending: [], removed: [], compressed: [] };
  const result = await performPhotoUpload({
    method: 'POST',
    headerSecret: SECRET,
    expectedSecret: SECRET,
    body: { job_id: JOB, kind: 'before', image_base64: TINY_JPEG },
    deps: deps(state),
  });
  assert.equal(result.status, 200);
  assert.equal(result.payload.mode, 'filed');
  assert.equal(state.pending.length, 0);
  assert.equal(state.photos.length, 1);
  assert.equal(state.photos[0].kind, 'before');
  assert.equal(state.photos[0].job_id, JOB);
  assert.match(state.objects[0].path, new RegExp(`^${JOB}/`));
});

test('a wrong secret, a missing secret, and the rate limit do not store a photo', async () => {
  const state = { windowCount: 0, burstCount: 0, attempts: 0, ids: 0, jobs: {}, objects: [], photos: [], pending: [], removed: [], compressed: [] };
  const wrong = await performPhotoUpload({
    method: 'POST', headerSecret: 'nope', expectedSecret: SECRET, body: { job_id: JOB, image_base64: TINY_JPEG }, deps: deps(state),
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.payload.error, 'Unauthorized.');
  const missingHeader = await performPhotoUpload({
    method: 'POST', headerSecret: '', expectedSecret: SECRET, body: { job_id: JOB, image_base64: TINY_JPEG }, deps: deps(state),
  });
  assert.equal(missingHeader.status, 401);
  const missing = await performPhotoUpload({
    method: 'POST', headerSecret: SECRET, expectedSecret: '', body: {}, deps: deps(state),
  });
  assert.equal(missing.status, 401);
  assert.notEqual(missing.status, 500);
  assert.equal(state.compressed.length, 0);
  state.windowCount = 30;
  const limited = await performPhotoUpload({
    method: 'POST', headerSecret: SECRET, expectedSecret: SECRET, body: { job_id: JOB, image_base64: TINY_JPEG }, deps: deps(state),
  });
  assert.equal(limited.status, 429);
  assert.equal(state.objects.length, 0);
  assert.equal(state.photos.length, 0);
  assert.equal(state.pending.length, 0);
  assert.equal(state.attempts, 0);
});

test('an authorized PNG is refused and nothing is stored', async () => {
  const state = { windowCount: 0, burstCount: 0, attempts: 0, ids: 0, jobs: { [JOB]: { id: JOB, job_number: 'SMK-1' } }, objects: [], photos: [], pending: [], removed: [], compressed: [] };
  const png = await performPhotoUpload({
    method: 'POST',
    headerSecret: SECRET,
    expectedSecret: SECRET,
    body: { job_id: JOB, kind: 'before', image_base64: 'iVBORw0KGgo=', content_type: 'image/png' },
    deps: deps(state),
  });
  assert.equal(png.status, 400);
  assert.match(png.payload.error, /JPEG/);
  assert.equal(state.objects.length, 0);
  assert.equal(state.photos.length, 0);
  assert.equal(state.pending.length, 0);
});

test('an error that contains the secret is not returned or logged', async () => {
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const result = await performPhotoUpload({
      method: 'POST',
      headerSecret: SECRET,
      expectedSecret: SECRET,
      body: { job_id: JOB, image_base64: TINY_JPEG },
      deps: {
        ...deps({ windowCount: 0, burstCount: 0, attempts: 0, ids: 0, jobs: { [JOB]: { id: JOB, job_number: 'SMK-1' } }, objects: [], photos: [], pending: [], removed: [], compressed: [] }),
        async compress() {
          throw new Error(`disk full ${SECRET}`);
        },
      },
    });
    assert.equal(result.status, 500);
    assert.equal(JSON.stringify(result).includes(SECRET), false);
    assert.equal(errors.some((line) => line.includes(SECRET)), false);
  } finally {
    console.error = original;
  }
});

test('the app files a pending photo only from the confirm button, and the send stub stays disabled', () => {
  const app = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const pending = app.slice(app.indexOf('async function renderPendingPhotos'), app.indexOf('async function confirmPendingPhoto'));
  assert.equal(/client_price|sub_pay|margin_pct/.test(pending), false);
  assert.equal(pending.includes('confirmPendingPhoto'), true);
  assert.equal(app.includes('File on this job'), true);
  assert.equal(app.slice(app.indexOf('async function fetchPendingPhotos'), app.indexOf('function pendingMatchText')).includes('confirmPendingPhoto'), false);
  const invoice = app.slice(app.indexOf('async function emailInvoice'), app.indexOf('async function markInvoiceSent'));
  assert.equal(invoice.includes('sendEmailViaResend'), true);
  assert.equal(invoice.includes('attachments:photoFiles'), true);
  const sendStub = readFileSync(new URL('../supabase/functions/office-send-job-email/index.ts', import.meta.url), 'utf8');
  assert.equal(sendStub.includes('410'), true);
  assert.equal(/api\.resend\.com|RESEND_API_KEY/.test(sendStub), false);
  const upload = readFileSync(new URL('../supabase/functions/office-upload-job-photo/index.ts', import.meta.url), 'utf8');
  assert.equal(/api\.resend\.com/.test(upload), false);
  assert.equal(upload.includes('OFFICE_PHOTO_UPLOAD_SECRET'), true);
  assert.equal(/x-sumak-upload-secret['"]\s*[:=]\s*['"][A-Za-z0-9+/=]{8,}['"]/.test(upload), false);
  const sql = readFileSync(new URL('../sql/2026-12-04-job-photo-kinds.sql', import.meta.url), 'utf8');
  assert.match(sql, /kind IN \('before', 'after', 'other'\)/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.pending_job_photos FROM PUBLIC, anon/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.photo_upload_attempts FROM PUBLIC, anon, authenticated/);
  assert.equal(sql.includes('ENABLE ROW LEVEL SECURITY'), true);
  const codec = readFileSync(new URL('../supabase/functions/_shared/photo-image.js', import.meta.url), 'utf8');
  assert.equal(/from\s+['"][^'"]*imagescript/.test(codec), false);
  assert.equal(/import\s*\(\s*['"]https?:/.test(codec), false);
  assert.equal(codec.includes('deno.land'), false);
  assert.equal(codec.includes('npm:'), false);
  assert.equal(/\bimport\s*\(/.test(codec), false);
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0x00, 0x11]);
  assert.equal(acceptStoredJpeg(jpeg), jpeg);
  assert.throws(() => acceptStoredJpeg(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), /JPEG/);
  const huge = new Uint8Array(PHOTO_UPLOAD_MAX_BYTES + 1);
  huge[0] = 0xff; huge[1] = 0xd8; huge[2] = 0xff;
  assert.throws(() => acceptStoredJpeg(huge), /too large/);
  const pack = readFileSync(new URL('../supabase/functions/_shared/photo-pack.js', import.meta.url), 'utf8');
  const mailer = readFileSync(new URL('../supabase/functions/send-email/index.ts', import.meta.url), 'utf8');
  assert.equal(pack.includes('imagescript'), false);
  assert.equal(mailer.includes('imagescript'), false);
  assert.equal(mailer.includes('photo-image'), false);
});
