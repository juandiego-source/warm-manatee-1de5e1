// Resize a JPEG or PNG to a 1600px JPEG for storage and email.
// imagescript runs inside the Edge Function. The browser compresses with canvas.

import { Image } from 'npm:imagescript@1.2.17';
import { PHOTO_JPEG_QUALITY, PHOTO_LONG_EDGE, sniffImage } from './photo-pack.js';

export async function compressToJpeg(bytes, { longEdge = PHOTO_LONG_EDGE, quality = PHOTO_JPEG_QUALITY } = {}) {
  const kind = sniffImage(bytes);
  if (kind !== 'jpeg' && kind !== 'png') {
    throw new Error('Send a JPEG or PNG.');
  }
  let image = await Image.decode(bytes);
  const long = Math.max(image.width, image.height);
  if (long > longEdge) {
    const scale = longEdge / long;
    image = image.resize(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  }
  let qualityNow = quality;
  let out = await image.encodeJPEG(qualityNow);
  if (out.length > 1_500_000 && qualityNow > 60) {
    qualityNow = 60;
    out = await image.encodeJPEG(qualityNow);
  }
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}
