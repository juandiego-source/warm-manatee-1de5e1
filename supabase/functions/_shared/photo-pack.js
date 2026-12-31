// Shared rules for job photo kinds, email size, and the bot upload.
// The app, send-email, and office-upload-job-photo all use this file.
// No secrets and no network calls belong here.

export const PHOTO_KINDS = ['before', 'during', 'after', 'problem', 'other'];
export const PHOTO_KIND_ORDER = ['before', 'during', 'after', 'problem', 'other'];
export const PHOTO_KIND_LABELS = {
  before: 'Before',
  during: 'During',
  after: 'After',
  problem: 'Problem',
  other: 'Other',
};
export const PHOTO_CAPTION_MAX = 500;
export const PHOTO_BUCKET_MAX_BYTES = 20 * 1024 * 1024;
export const PHOTO_SHARE_DEFAULT_DAYS = 30;
export const PHOTO_SHARE_MAX_DAYS = 30;
export const PHOTO_SHARE_TOKEN_BYTES = 32;
export const PHOTO_LONG_EDGE = 1600;
export const PHOTO_JPEG_QUALITY = 80;
export const PHOTO_EMAIL_CAP = 5_000_000;
export const PHOTO_EMAIL_OVERHEAD = 96 * 1024;
export const PHOTO_EMAIL_MAX = 24;
export const PHOTO_UPLOAD_MAX_BYTES = 12 * 1024 * 1024;
export const UPLOAD_LIMIT_WINDOW_MS = 10 * 60 * 1000;
export const UPLOAD_LIMIT_MAX = 30;
export const UPLOAD_BURST_WINDOW_MS = 60 * 1000;
export const UPLOAD_BURST_MAX = 8;
export const UPLOAD_SECRET_MAX = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function cleanUuid(value) {
  const id = String(value || '').trim();
  return UUID.test(id) ? id.toLowerCase() : '';
}

export function normalizePhotoKind(value) {
  const kind = String(value || '').trim().toLowerCase();
  return PHOTO_KINDS.includes(kind) ? kind : '';
}

export function groupPhotos(rows) {
  const groups = { before: [], during: [], after: [], problem: [], other: [] };
  for (const row of rows || []) {
    const kind = normalizePhotoKind(row && row.kind) || 'other';
    groups[kind].push(row);
  }
  return groups;
}

export function orderedForEmail(rows) {
  const groups = groupPhotos(rows);
  return PHOTO_KIND_ORDER.flatMap((kind) => groups[kind] || []);
}

export function photoKindLabel(kind) {
  return PHOTO_KIND_LABELS[normalizePhotoKind(kind) || 'other'] || 'Other';
}

export function cleanPhotoCaption(value) {
  const text = String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, PHOTO_CAPTION_MAX) : '';
}

export function photoFilename(kind, number) {
  const n = Math.max(1, Math.min(99, Number(number) || 1));
  const label = kind === 'before' ? 'before' : kind === 'after' ? 'after' : 'photo';
  return `${label}-${n}.jpg`;
}

export function assignPhotoFilenames(photos) {
  // during, problem, and other stay photo-N.jpg so a live send-email that
  // still allows only before/after/photo names can attach them.
  const counts = { before: 0, after: 0, photo: 0 };
  return (photos || []).map((photo) => {
    const kind = normalizePhotoKind(photo && photo.kind) || 'other';
    const bucket = kind === 'before' || kind === 'after' ? kind : 'photo';
    counts[bucket] += 1;
    return { ...photo, kind, filename: photoFilename(kind, counts[bucket]) };
  });
}

export function beforeAfterPairs(rows) {
  const groups = groupPhotos(rows);
  const n = Math.max(groups.before.length, groups.after.length);
  const pairs = [];
  for (let i = 0; i < n; i++) {
    pairs.push({ before: groups.before[i] || null, after: groups.after[i] || null });
  }
  return pairs;
}

export function newShareToken() {
  const bytes = new Uint8Array(PHOTO_SHARE_TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function hashShareToken(token) {
  const value = String(token || '').trim();
  if (!/^[A-Za-z0-9_-]{32,86}$/.test(value)) return '';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const SHARE_BLOCKED = /client_price|sub_pay|margin|invoice|subcontractor|customer_name|profit/i;

export function publicShareView(payload) {
  const src = payload && typeof payload === 'object' ? payload : {};
  if (src.expired) return { expired: true };
  const photos = Array.isArray(src.photos) ? src.photos : [];
  const view = {
    expired: false,
    brand: 'SUMAK',
    scope: src.scope === 'photo' ? 'photo' : 'job',
    address: String(src.address || '').replace(/\s+/g, ' ').trim().slice(0, 200),
    job_number: String(src.job_number || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 32),
    job_date: src.job_date ? String(src.job_date).slice(0, 10) : '',
    expires_at: src.expires_at || '',
    photos: photos.map((photo) => ({
      id: cleanUuid(photo && photo.id),
      kind: normalizePhotoKind(photo && photo.kind) || 'other',
      caption: cleanPhotoCaption(photo && photo.caption),
      url: String((photo && photo.url) || ''),
    })).filter((photo) => photo.url.startsWith('https://')),
  };
  const dumped = JSON.stringify(view);
  if (SHARE_BLOCKED.test(dumped)) {
    return { expired: true };
  }
  return view;
}

export function attachmentWireBytes(decodedBytes) {
  const n = Math.max(0, Number(decodedBytes) || 0);
  return 4 * Math.ceil(n / 3);
}

export function base64DecodedLength(value) {
  const s = String(value || '').replace(/\s/g, '');
  if (!s || s.length % 4 !== 0) return -1;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return -1;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  return (s.length / 4) * 3 - pad;
}

export function looksLikeJpegBase64(value) {
  const s = String(value || '').replace(/\s/g, '');
  return s.startsWith('/9j/');
}

export function safeJpegFilename(name) {
  const match = String(name || '').trim().match(/^(before|after|photo)-(\d{1,2})\.jpe?g$/i);
  if (!match) return '';
  const n = Number(match[2]);
  if (!n || n > 99) return '';
  return photoFilename(match[1].toLowerCase() === 'photo' ? 'other' : match[1].toLowerCase(), n);
}

// photos: [{ bytes, ... }] already in the order they should be considered.
// A photo that does not fit is linked, and later smaller photos can still attach.
export function planPhotoAttachments(photos, { pdfBytes = 0, cap = PHOTO_EMAIL_CAP, overhead = PHOTO_EMAIL_OVERHEAD, maxCount = PHOTO_EMAIL_MAX } = {}) {
  const attached = [];
  const linked = [];
  let used = attachmentWireBytes(pdfBytes) + overhead;
  for (const photo of photos || []) {
    const bytes = Number(photo && photo.bytes);
    const wire = attachmentWireBytes(bytes) + 512;
    const tooBig = !Number.isFinite(bytes) || bytes < 0 || bytes > cap || wire > cap;
    if (tooBig || attached.length >= maxCount || used + wire > cap) {
      linked.push(photo);
      continue;
    }
    used += wire;
    attached.push(photo);
  }
  return { attached: assignPhotoFilenames(attached), linked, usedBytes: used };
}

export function reviewPhotoAttachments(list, { pdfBase64 = '', cap = PHOTO_EMAIL_CAP, overhead = PHOTO_EMAIL_OVERHEAD } = {}) {
  if (list == null) return { ok: true, attachments: [] };
  if (!Array.isArray(list)) return { ok: false, error: 'Photo attachments must be a list.' };
  if (list.length > PHOTO_EMAIL_MAX) return { ok: false, error: 'Too many photo attachments.' };
  const pdf = String(pdfBase64 || '').replace(/\s/g, '');
  if (pdf && base64DecodedLength(pdf) < 0) return { ok: false, error: 'The PDF attachment was not valid.' };
  let used = pdf.length + overhead;
  const attachments = [];
  for (const item of list) {
    const filename = safeJpegFilename(item && item.filename);
    const content = String((item && item.content) || '').replace(/\s/g, '');
    if (!filename) return { ok: false, error: 'A photo attachment has an unexpected name.' };
    if (base64DecodedLength(content) < 0) return { ok: false, error: 'A photo attachment was not valid.' };
    if (!looksLikeJpegBase64(content)) return { ok: false, error: 'Photo attachments must be JPEG files.' };
    const wire = content.length + 512;
    if (used + wire > cap) return { ok: false, error: 'The email is over the 5 MB limit. Attach fewer photos.' };
    used += wire;
    attachments.push({ filename, content });
  }
  return { ok: true, attachments };
}

export function cleanMatchLabel(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
}

export function cleanSourceNote(value) {
  return cleanMatchLabel(value).slice(0, 160);
}

export function cleanMatchVia(value) {
  const via = String(value || '').trim().toLowerCase();
  if (via === 'work_order' || via === 'address') return via;
  return '';
}

export function escapeIlike(value) {
  return String(value || '').replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

// Direct file only when the caller names a job and does not send a match.
// A work-order or address match always waits for an admin, even if a job id is included.
export function uploadMode(body) {
  const source = body && typeof body === 'object' ? body : {};
  const stageFlag = source.stage === true || source.stage === 'true' || String(source.mode || '').toLowerCase() === 'stage';
  const matchVia = cleanMatchVia(source.match_via);
  const matchLabel = cleanMatchLabel(source.match_label);
  const suggested = cleanUuid(source.suggested_job_id);
  const jobId = cleanUuid(source.job_id);
  const hasMatch = !!(matchVia || matchLabel || suggested);
  if (stageFlag || hasMatch) {
    return { mode: 'stage', jobId: '', suggestedJobId: suggested || jobId, matchVia, matchLabel };
  }
  if (!jobId) {
    return { error: 'Add a job_id to file the photo, or set stage to true to hold it for the office.' };
  }
  return { mode: 'file', jobId, suggestedJobId: '', matchVia: '', matchLabel: '' };
}

export function rateLimitDecision({ windowCount = 0, burstCount = 0 } = {}) {
  if (Number(windowCount) >= UPLOAD_LIMIT_MAX || Number(burstCount) >= UPLOAD_BURST_MAX) return 'limit';
  return 'allow';
}

export function sniffImage(bytes) {
  if (!bytes || bytes.length < 3) return '';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  return '';
}

export function decodeBase64(value) {
  const s = String(value || '').replace(/\s/g, '');
  const declared = base64DecodedLength(s);
  if (declared < 0) return null;
  try {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch (_err) {
    return null;
  }
}

export async function uploadSecretMatches(provided, expected) {
  const got = String(provided || '');
  const want = String(expected || '');
  if (!want || !got || got.length > UPLOAD_SECRET_MAX || want.length > UPLOAD_SECRET_MAX) return false;
  const enc = new TextEncoder();
  const hash = async (value) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(value)));
  const a = await hash(got);
  const b = await hash(want);
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a[i] || 0) ^ (b[i] || 0);
  return diff === 0;
}
