// Resize a JPEG or PNG to a 1600px JPEG for the upload function.
// The browser compresses with canvas. This file is only for the Edge Function.
//
// Do not use the npm imagescript package. It loads codecs/node, a native
// .node addon, and Supabase Edge rejects it with "unsupported arch/platform"
// before the request handler runs, so every call (including a bad secret)
// comes back 500. The Deno build below is WASM and is imported only when a
// photo is actually compressed, after the upload secret has been checked.
// imagescript 1.4.0's WASM imports fail on Deno 2 ("Import env not a dependency").
// 1.2.17 encodes, decodes, and resizes under Deno.

import { PHOTO_JPEG_QUALITY, PHOTO_LONG_EDGE, sniffImage } from './photo-pack.js';

const IMAGESCRIPT = 'https://deno.land/x/imagescript@1.2.17/mod.ts';

let imageClass;

async function loadImageClass() {
  if (!imageClass) {
    const mod = await import(IMAGESCRIPT);
    imageClass = mod.Image;
    if (!imageClass) throw new Error('The image decoder did not load.');
  }
  return imageClass;
}

export async function compressToJpeg(bytes, { longEdge = PHOTO_LONG_EDGE, quality = PHOTO_JPEG_QUALITY } = {}) {
  const kind = sniffImage(bytes);
  if (kind !== 'jpeg' && kind !== 'png') {
    throw new Error('Send a JPEG or PNG.');
  }
  const Image = await loadImageClass();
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
