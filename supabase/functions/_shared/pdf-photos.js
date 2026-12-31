// Which job photos become extra invoice-PDF pages.
// The browser imports this. send-email does not.
// No network, no prices, no sub names.

import { normalizePhotoKind, orderedForEmail } from './photo-pack.js';

export const PDF_PHOTO_MAX = 8;
export const PDF_PHOTO_BYTE_BUDGET = 2_500_000;

const HEADING = { before: 'Before', during: 'During', after: 'After', problem: 'Problem', other: 'Other' };

// photos: already classified, each may carry bytes, address, and kind.
// Before, During, After, Problem, then Other. Two photos per page. A page does
// not mix a kind or an address. Photos past the count or the byte budget are dropped.
export function planInvoicePhotoPages(photos, { maxPhotos = PDF_PHOTO_MAX, byteBudget = PDF_PHOTO_BYTE_BUDGET } = {}) {
  const ordered = orderedForEmail(photos || []);
  const kept = [];
  const dropped = [];
  let used = 0;
  const limit = Math.max(0, Number(maxPhotos) || 0);
  const budget = Math.max(0, Number(byteBudget) || 0);
  for (const photo of ordered) {
    const bytes = Number(photo && photo.bytes);
    const known = Number.isFinite(bytes) && bytes >= 0;
    if (!known || kept.length >= limit || bytes > budget || used + bytes > budget) {
      dropped.push(photo);
      continue;
    }
    used += bytes;
    kept.push(photo);
  }
  const sections = [];
  for (const photo of kept) {
    const kind = normalizePhotoKind(photo && photo.kind) || 'other';
    const address = String((photo && photo.address) || '').replace(/\s+/g, ' ').trim();
    const key = `${kind}\n${address}`;
    let section = sections.find((item) => item.key === key);
    if (!section) {
      section = { key, kind, heading: HEADING[kind] || 'Other', address, photos: [] };
      sections.push(section);
    }
    section.photos.push(photo);
  }
  const pages = [];
  for (const section of sections) {
    for (let i = 0; i < section.photos.length; i += 2) {
      pages.push({
        kind: section.kind,
        heading: section.heading,
        address: section.address,
        photos: section.photos.slice(i, i + 2),
      });
    }
  }
  return { pages, kept, dropped, usedBytes: used };
}
