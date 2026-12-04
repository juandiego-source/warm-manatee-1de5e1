// Store a JPEG the caller already resized.
//
// The office app compresses in the browser (about 1600px, quality 80) before
// it uploads. This function does not decode. Supabase Edge (Deno 2.1.4) will
// not load a remote module at request time, and the npm imagescript package
// is a native addon the runtime rejects. There is no imagescript import here,
// static or dynamic.
//
// Callers of office-upload-job-photo must send a JPEG. PNG is rejected.
// The bytes are stored as-is after the magic-byte and size checks.

import { PHOTO_UPLOAD_MAX_BYTES, sniffImage } from './photo-pack.js';

export function acceptStoredJpeg(bytes) {
  if (!bytes || sniffImage(bytes) !== 'jpeg') {
    throw new Error('Send a JPEG.');
  }
  if (bytes.length > PHOTO_UPLOAD_MAX_BYTES) {
    throw new Error('That image is too large.');
  }
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}
