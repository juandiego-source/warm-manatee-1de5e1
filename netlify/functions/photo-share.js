// Public photo page for a WhatsApp link: /s/<token>
// No login. The page is branded SUMAK and shows address, date, photos, and notes.
// It does not show prices, sub names, sub pay, or margins.

const SB_URL = 'https://nrnnpprcshkgroghhbro.supabase.co';
const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5ybm5wcHJjc2hrZ3JvZ2hoYnJvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc0MTAwOTYsImV4cCI6MjA5Mjk4NjA5Nn0.pRjE7f8h8xwibZG2X7prT-xOKhcKrBxB6VGs8zMYlNs';

const KIND_LABEL = { before: 'Before', during: 'During', after: 'After', problem: 'Problem', other: 'Other' };
const KIND_ORDER = ['before', 'during', 'after', 'problem', 'other'];

function decodeToken(raw) {
  try {
    return decodeURIComponent(String(raw || '')).trim();
  } catch (e) {
    return String(raw || '').trim();
  }
}

function tokenFrom(event) {
  const paths = [String((event && event.path) || '')];
  const rawUrl = String((event && event.rawUrl) || '');
  if (rawUrl) {
    try { paths.push(new URL(rawUrl).pathname); } catch (e) {}
  }
  const headers = (event && event.headers) || {};
  const original = headers['x-nf-original-pathname'] || headers['x-forwarded-uri'] || '';
  if (original) paths.push(String(original).split('?')[0]);
  for (const path of paths) {
    const match = String(path).match(/\/s\/([A-Za-z0-9_-]{32,86})/);
    if (match) return decodeToken(match[1]);
  }
  const q = (event && event.queryStringParameters) || {};
  if (q.token) return decodeToken(q.token);
  return '';
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function prettyDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
  if (!m) return '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return months[Number(m[2]) - 1] + ' ' + Number(m[3]) + ', ' + m[1];
}

function page(title, body) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=Plus+Jakarta+Sans:wght@400;600&display=swap" rel="stylesheet">
<style>
  body{margin:0;background:#f6f1eb;color:#1a1614;font-family:'Plus Jakarta Sans',sans-serif;}
  main{max-width:720px;margin:0 auto;padding:28px 18px 48px;}
  .brand{font-family:'Cormorant Garamond',serif;letter-spacing:0.16em;font-size:28px;color:#8B1A1A;font-weight:700;}
  h1{font-family:'Cormorant Garamond',serif;font-size:32px;margin:10px 0 6px;}
  .meta{color:#5a5250;font-size:14px;line-height:1.5;}
  h2{font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#8a8078;margin:28px 0 10px;}
  figure{margin:0 0 16px;background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 8px 24px rgba(26,22,20,0.08);}
  img{display:block;width:100%;height:auto;background:#eee2d8;}
  figcaption{padding:10px 12px 12px;font-size:13px;color:#5a5250;}
  .pair{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:18px 0 8px;}
  .pair figure{margin:0;}
  .pair .lbl{font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;padding:8px 10px 0;color:#8B1A1A;}
  .foot{margin-top:28px;font-size:12px;color:#8a8078;}
  @media (max-width:560px){.pair{grid-template-columns:1fr;}}
</style>
</head>
<body>
<main>
  <div class="brand">SUMAK</div>
  ${body}
</main>
</body>
</html>`;
}

function unavailable(message) {
  return page('SUMAK photos', `<h1>Photos</h1><p class="meta">${esc(message)}</p>`);
}

function renderShare(data) {
  const photos = Array.isArray(data.photos) ? data.photos : [];
  const groups = { before: [], during: [], after: [], problem: [], other: [] };
  for (const photo of photos) {
    const kind = KIND_LABEL[photo.kind] ? photo.kind : 'other';
    groups[kind].push(photo);
  }
  const pairs = [];
  const n = Math.max(groups.before.length, groups.after.length);
  for (let i = 0; i < n; i++) pairs.push({ before: groups.before[i] || null, after: groups.after[i] || null });
  const pairHtml = pairs.length ? `<h2>Before and after</h2>${pairs.map((pair) => `<div class="pair">${['before', 'after'].map((side) => {
    const photo = pair[side];
    if (!photo) return `<figure><div class="lbl">${KIND_LABEL[side]}</div><figcaption>None yet</figcaption></figure>`;
    return `<figure><div class="lbl">${KIND_LABEL[side]}</div><img src="${esc(photo.url)}" alt="${KIND_LABEL[side]} photo">${photo.caption ? `<figcaption>${esc(photo.caption)}</figcaption>` : ''}</figure>`;
  }).join('')}</div>`).join('')}` : '';
  const sections = KIND_ORDER.map((kind) => {
    const rows = groups[kind];
    if (!rows.length) return '';
    return `<h2>${KIND_LABEL[kind]}</h2>${rows.map((photo) => `<figure><img src="${esc(photo.url)}" alt="${KIND_LABEL[kind]} photo">${photo.caption ? `<figcaption>${esc(photo.caption)}</figcaption>` : ''}</figure>`).join('')}`;
  }).join('');
  const when = prettyDate(data.job_date);
  return page('SUMAK photos', `
    <h1>Job photos</h1>
    <div class="meta">${data.address ? esc(data.address) : 'SUMAK job'}${when ? `<br>${esc(when)}` : ''}${data.job_number ? `<br>${esc(data.job_number)}` : ''}</div>
    ${pairHtml}
    ${sections || '<p class="meta">No photos are on this link.</p>'}
    <div class="foot">This SUMAK link expires. It shows job photos only.</div>
  `);
}

async function lookup(token) {
  const res = await fetch(SB_URL + '/functions/v1/photo-share', {
    method: 'POST',
    headers: {
      apikey: SB_KEY,
      Authorization: 'Bearer ' + SB_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ token }),
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch (e) { data = null; }
  }
  return { status: res.status, data };
}

exports.handler = async (event) => {
  const token = tokenFrom(event);
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
  };
  if (!token) {
    return { statusCode: 404, headers, body: unavailable('This photo link is not available.') };
  }
  try {
    const result = await lookup(token);
    if (result.status === 410) {
      return { statusCode: 410, headers, body: unavailable('This photo link has expired.') };
    }
    if (result.status !== 200 || !result.data || result.data.brand !== 'SUMAK') {
      return { statusCode: 404, headers, body: unavailable('This photo link is not available.') };
    }
    const dumped = JSON.stringify(result.data);
    if (/client_price|sub_pay|margin|subcontractor/i.test(dumped)) {
      return { statusCode: 404, headers, body: unavailable('This photo link is not available.') };
    }
    return { statusCode: 200, headers, body: renderShare(result.data) };
  } catch (e) {
    return { statusCode: 502, headers, body: unavailable('This photo link could not be opened.') };
  }
};

exports.tokenFrom = tokenFrom;
exports.renderShare = renderShare;
