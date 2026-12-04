// Run with Deno, the same runtime family as Supabase Edge:
//   deno test --allow-net --allow-read test/photo-resize.deno.ts
// Node cannot load the WASM decoder. The node tests cover auth without it.

import { Image } from 'https://deno.land/x/imagescript@1.2.17/mod.ts';
import { compressToJpeg } from '../supabase/functions/_shared/photo-image.js';

function assert(cond: boolean, message: string) {
  if (!cond) throw new Error(message);
}

Deno.test('a large JPEG and PNG become a 1600px JPEG', async () => {
  const big = new Image(2000, 1200);
  big.fill(0xff336699);
  const jpeg = await big.encodeJPEG(90);
  const fromJpeg = await compressToJpeg(jpeg);
  assert(fromJpeg[0] === 0xff && fromJpeg[1] === 0xd8, 'jpeg output is not a JPEG');
  const decodedJpeg = await Image.decode(fromJpeg);
  assert(Math.max(decodedJpeg.width, decodedJpeg.height) === 1600, `jpeg long edge ${decodedJpeg.width}x${decodedJpeg.height}`);
  assert(decodedJpeg.width === 1600 && decodedJpeg.height === 960, `jpeg size ${decodedJpeg.width}x${decodedJpeg.height}`);

  const png = await big.encode();
  const fromPng = await compressToJpeg(png);
  assert(fromPng[0] === 0xff && fromPng[1] === 0xd8, 'png output is not a JPEG');
  const decodedPng = await Image.decode(fromPng);
  assert(decodedPng.width === 1600 && decodedPng.height === 960, `png size ${decodedPng.width}x${decodedPng.height}`);
});

Deno.test('a photo already under 1600px is not enlarged', async () => {
  const small = new Image(80, 40);
  small.fill(0xff112233);
  const jpeg = await small.encodeJPEG(80);
  const out = await compressToJpeg(jpeg);
  const decoded = await Image.decode(out);
  assert(decoded.width === 80 && decoded.height === 40, `small size ${decoded.width}x${decoded.height}`);
});
