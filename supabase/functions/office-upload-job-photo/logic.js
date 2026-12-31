// Decide what office-upload-job-photo does. The HTTP wrapper in index.ts
// supplies the database. This file never reads or logs the upload secret.

import {
  PHOTO_UPLOAD_MAX_BYTES,
  UPLOAD_BURST_WINDOW_MS,
  UPLOAD_LIMIT_WINDOW_MS,
  base64DecodedLength,
  cleanSourceNote,
  cleanUuid,
  decodeBase64,
  normalizePhotoKind,
  rateLimitDecision,
  sniffImage,
  uploadMode,
  uploadSecretMatches,
} from '../_shared/photo-pack.js';

function fail(status, error) {
  return { status, payload: { error } };
}

const JPEG_ONLY = 'Send a JPEG already resized to about 1600px on the long edge.';

function contentType(body) {
  return String((body && (body.content_type || body.contentType)) || '').split(';')[0].trim().toLowerCase();
}

function imageBytes(body) {
  const type = contentType(body);
  if (type && type !== 'image/jpeg' && type !== 'image/jpg') return { error: JPEG_ONLY };
  const raw = String((body && (body.image_base64 || body.imageBase64)) || '').replace(/\s/g, '');
  const declared = base64DecodedLength(raw);
  if (declared < 0) return { error: 'The image was not valid base64.' };
  if (declared > PHOTO_UPLOAD_MAX_BYTES) return { error: 'That image is too large. Send a photo under 12 MB.' };
  const bytes = decodeBase64(raw);
  if (!bytes) return { error: 'The image was not valid base64.' };
  if (sniffImage(bytes) !== 'jpeg') return { error: JPEG_ONLY };
  return { bytes };
}

export async function performPhotoUpload({ method, headerSecret, expectedSecret, body, deps }) {
  if (method !== 'POST') return fail(405, 'POST only.');
  // A missing or wrong secret is 401. Checked before any image work so a
  // decoder failure cannot turn these calls into a 500.
  if (!expectedSecret) return fail(401, 'Unauthorized.');
  const allowed = await uploadSecretMatches(headerSecret, expectedSecret);
  if (!allowed) return fail(401, 'Unauthorized.');
  if (!deps) return fail(500, 'Photo upload is not configured.');
  try {
    const windowCount = await deps.countAttempts(UPLOAD_LIMIT_WINDOW_MS);
    const burstCount = await deps.countAttempts(UPLOAD_BURST_WINDOW_MS);
    if (rateLimitDecision({ windowCount, burstCount }) === 'limit') {
      return fail(429, 'Too many photo uploads. Try again in a few minutes.');
    }
    await deps.recordAttempt();
    if (deps.purgeOldAttempts) {
      try { await deps.purgeOldAttempts(); } catch (_err) { /* the upload can still proceed */ }
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'JSON body required.');
    const mode = uploadMode(body);
    if (mode.error) return fail(400, mode.error);
    const kindInput = body.kind == null || String(body.kind).trim() === '' ? 'other' : body.kind;
    const kind = normalizePhotoKind(kindInput);
    if (!kind) return fail(400, 'Kind must be before, during, after, problem, or other.');
    const image = imageBytes(body);
    if (image.error) return fail(400, image.error);
    const jpeg = await deps.compress(image.bytes);
    if (!jpeg || !jpeg.length || sniffImage(jpeg) !== 'jpeg') return fail(400, 'That image could not be compressed.');

    if (mode.mode === 'stage') {
      const pendingId = cleanUuid(await deps.newId());
      if (!pendingId) return fail(500, 'The photo was not saved.');
      let suggestedJobId = '';
      let jobNumber = '';
      if (mode.suggestedJobId) {
        const job = await deps.jobById(mode.suggestedJobId);
        if (job && job.id) {
          suggestedJobId = job.id;
          jobNumber = job.job_number || '';
        }
      }
      if (!suggestedJobId && mode.matchVia && mode.matchLabel) {
        const found = mode.matchVia === 'address'
          ? await deps.jobByAddress(mode.matchLabel)
          : await deps.jobByNumber(mode.matchLabel);
        if (found && found.id) {
          suggestedJobId = found.id;
          jobNumber = found.job_number || '';
        }
      }
      const storagePath = `pending/${pendingId}.jpg`;
      await deps.putObject(storagePath, jpeg);
      try {
        await deps.insertPending({
          id: pendingId,
          storage_path: storagePath,
          kind,
          suggested_job_id: suggestedJobId || null,
          match_via: mode.matchVia || null,
          match_label: mode.matchLabel || null,
          source_note: cleanSourceNote(body.source_note) || null,
          byte_size: jpeg.length,
        });
      } catch (err) {
        try { await deps.removeObject(storagePath); } catch (_err) { /* best effort */ }
        throw err;
      }
      return {
        status: 200,
        payload: {
          ok: true,
          mode: 'staged',
          pending_id: pendingId,
          suggested_job_id: suggestedJobId || null,
          job_number: jobNumber || null,
          kind,
        },
      };
    }

    const job = await deps.jobById(mode.jobId);
    if (!job || !job.id) return fail(400, 'That job was not found.');
    const photoPath = `${job.id}/${cleanUuid(await deps.newId())}.jpg`;
    await deps.putObject(photoPath, jpeg);
    let photo;
    try {
      photo = await deps.insertJobPhoto({
        job_id: job.id,
        url: deps.publicUrl(photoPath),
        kind,
      });
    } catch (err) {
      try { await deps.removeObject(photoPath); } catch (_err) { /* best effort */ }
      throw err;
    }
    return {
      status: 200,
      payload: { ok: true, mode: 'filed', photo_id: photo.id, job_id: job.id, kind },
    };
  } catch (err) {
    const secret = String(expectedSecret || '');
    let message = String(err && err.message || 'failed');
    if (secret && message.includes(secret)) message = 'failed';
    if (message === 'Send a JPEG.' || message === 'That image is too large.') {
      return fail(400, message === 'Send a JPEG.' ? JPEG_ONLY : 'That image is too large. Send a photo under 12 MB.');
    }
    console.error('office-upload-job-photo', message.slice(0, 180));
    return fail(500, 'The photo was not saved.');
  }
}
