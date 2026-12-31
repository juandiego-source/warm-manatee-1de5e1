// Public photo share lookup. No login. The secret is the token in /s/<token>.
// Returns SUMAK-safe fields and short-lived signed image URLs.
// Never returns client price, sub name, sub pay, margin, or customer contact.
// This function only opens an existing office-created link. It does not create
// share links. Links last 30 days. A sub cannot create a link here or in the table.
//
// Deploy with the gateway JWT check OFF:
//   supabase functions deploy photo-share --no-verify-jwt --project-ref nrnnpprcshkgroghhbro
// Do not deploy stripe-webhook for this change.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { hashShareToken, publicShareView } from '../_shared/photo-pack.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const LOOKUP_WINDOW_MS = 10 * 60 * 1000;
const LOOKUP_MAX = 60;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function adminClient() {
  const url = Deno.env.get('SUPABASE_URL') || '';
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function storagePath(raw: string) {
  const path = String(raw || '').split('?')[0].replace(/^\/+/, '');
  if (!path || path.includes('..') || path.startsWith('pending/')) return '';
  if (!/^[0-9a-f-]{36}\/[A-Za-z0-9._-]+$/i.test(path)) return '';
  return path;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'POST only.' });

  const client = adminClient();
  if (!client) return json(500, { error: 'Photo share is not configured.' });

  let body: { token?: string } = {};
  try {
    body = await req.json();
  } catch (_err) {
    return json(400, { error: 'JSON body required.' });
  }

  if (body && (body.action === 'create' || body.create || body.job_id || body.photo_id)) {
    return json(403, { error: 'Only the office can create a share link.' });
  }
  const tokenHash = await hashShareToken(body && body.token);
  if (!tokenHash) return json(404, { error: 'This photo link is not available.' });

  const since = new Date(Date.now() - LOOKUP_WINDOW_MS).toISOString();
  const counted = await client
    .from('photo_share_lookups')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', since);
  if ((counted.count || 0) >= LOOKUP_MAX) {
    return json(429, { error: 'Too many photo link opens. Try again in a few minutes.' });
  }
  await client.from('photo_share_lookups').insert({});
  const cutoff = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  await client.from('photo_share_lookups').delete().lt('created_at', cutoff);

  const looked = await client.rpc('photo_share_payload', { p_token_hash: tokenHash });
  if (looked.error || !looked.data) return json(404, { error: 'This photo link is not available.' });
  if (looked.data.expired) return json(410, { error: 'This photo link has expired.' });

  const photos = [];
  for (const photo of looked.data.photos || []) {
    const path = storagePath(photo && photo.path);
    if (!path) continue;
    const signed = await client.storage.from('job-photos').createSignedUrl(path, 60 * 60);
    const url = signed.data && signed.data.signedUrl;
    if (!url) continue;
    photos.push({
      id: photo.id,
      kind: photo.kind,
      caption: photo.caption,
      url,
    });
  }

  const view = publicShareView({ ...looked.data, photos });
  if (view.expired) return json(404, { error: 'This photo link is not available.' });
  return json(200, view);
});
