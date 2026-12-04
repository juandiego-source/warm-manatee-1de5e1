// Deno 2.1.x, the Supabase Edge runtime. No network and no remote imports.
//   /path/to/deno-2.1.4 test --no-check test/photo-resize.deno.ts

import { acceptStoredJpeg } from '../supabase/functions/_shared/photo-image.js';
import { performPhotoUpload } from '../supabase/functions/office-upload-job-photo/logic.js';
import { PHOTO_UPLOAD_MAX_BYTES } from '../supabase/functions/_shared/photo-pack.js';

function assert(cond: boolean, message: string) {
  if (!cond) throw new Error(message);
}

Deno.test('a JPEG is stored unchanged and a PNG or oversized file is refused', () => {
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
  const stored = acceptStoredJpeg(jpeg);
  assert(stored === jpeg, 'jpeg bytes were rewritten');
  let pngRejected = false;
  try {
    acceptStoredJpeg(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  } catch (_err) {
    pngRejected = true;
  }
  assert(pngRejected, 'png was accepted');
  const huge = new Uint8Array(PHOTO_UPLOAD_MAX_BYTES + 1);
  huge[0] = 0xff;
  huge[1] = 0xd8;
  huge[2] = 0xff;
  let hugeRejected = false;
  try {
    acceptStoredJpeg(huge);
  } catch (_err) {
    hugeRejected = true;
  }
  assert(hugeRejected, 'oversized jpeg was accepted');
});

Deno.test('the handler files a JPEG and rejects a bad secret without loading a decoder', async () => {
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
  const body = {
    job_id: '11111111-1111-4111-8111-111111111111',
    kind: 'after',
    content_type: 'image/jpeg',
    image_base64: btoa(String.fromCharCode(...jpeg)),
  };
  const objects: { path: string; bytes: Uint8Array }[] = [];
  const deps = {
    async countAttempts() { return 0; },
    async recordAttempt() {},
    async compress(bytes: Uint8Array) { return acceptStoredJpeg(bytes); },
    async newId() { return 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; },
    async jobById(id: string) { return { id, job_number: 'SMK-1' }; },
    async jobByNumber() { return null; },
    async jobByAddress() { return null; },
    async putObject(path: string, bytes: Uint8Array) { objects.push({ path, bytes }); },
    async removeObject() {},
    publicUrl(path: string) { return `https://example.test/job-photos/${path}`; },
    async insertJobPhoto(row: { url: string }) { return { id: 'photo', ...row }; },
    async insertPending() { throw new Error('should not stage'); },
  };
  const denied = await performPhotoUpload({
    method: 'POST', headerSecret: 'nope', expectedSecret: 'the-secret', body, deps,
  });
  assert(denied.status === 401, `denied status ${denied.status}`);
  assert(objects.length === 0, 'denied call stored a file');
  const filed = await performPhotoUpload({
    method: 'POST', headerSecret: 'the-secret', expectedSecret: 'the-secret', body, deps,
  });
  assert(filed.status === 200 && filed.payload.mode === 'filed', JSON.stringify(filed));
  const stored = objects[0].bytes;
  assert(objects.length === 1 && stored.length === jpeg.length && stored[0] === 0xff && stored[1] === 0xd8 && stored[3] === 0xd9, 'stored bytes were rewritten');
});
