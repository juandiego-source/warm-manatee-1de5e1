// Sumak Ops — send a browser push for one notification row.
//
// Deploy (from a machine logged into the Supabase CLI):
//   supabase functions deploy send-push --project-ref nrnnpprcshkgroghhbro
//
// Leave the gateway JWT check on when Vault has service_role_key. The
// database trigger sends Authorization: Bearer <service role key> from Vault
// when that secret exists, and x-cron-secret when Vault has cron_secret.
// Set the function secret CRON_SECRET to that same value.
//
// Deploy with --no-verify-jwt only if Vault has no service_role_key and the
// trigger must rely on x-cron-secret alone.
//
// A signed-in admin may call it. A subcontractor login cannot.
// VAPID_PUBLIC_KEY must match the key in index.html.
// VAPID_SUBJECT defaults to mailto:office@sumaklawncare.com when unset.
//
// Expired browser subscriptions (HTTP 404 or 410) are deleted so the next
// alert is not wasted on a dead device. Other failures are counted and
// logged. A missing subscription list returns sent: 0 instead of failing
// the notification insert.

import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

function timingSafeEqual(a, b) {
  const aa = new TextEncoder().encode(String(a));
  const bb = new TextEncoder().encode(String(b));
  if (aa.length !== bb.length || aa.length === 0) return false;
  let out = 0;
  for (let i = 0; i < aa.length; i++) out |= aa[i] ^ bb[i];
  return out === 0;
}

function adminClient() {
  const url = Deno.env.get('SUPABASE_URL') || '';
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!url || !key) throw new Error('Supabase service role is not available in this function.');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function bearer(req) {
  const header = req.headers.get('Authorization') || '';
  return header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
}

async function allowedCaller(req) {
  const cron = Deno.env.get('CRON_SECRET') || '';
  const presented = req.headers.get('x-cron-secret') || '';
  if (cron && presented && timingSafeEqual(presented, cron)) return true;
  const token = bearer(req);
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (token && service && timingSafeEqual(token, service)) return true;
  const url = Deno.env.get('SUPABASE_URL') || '';
  const anon = Deno.env.get('SUPABASE_ANON_KEY') || '';
  if (!token || !url || !anon || !service) return false;
  const res = await fetch(`${url}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anon },
  });
  if (!res.ok) return false;
  const user = await res.json();
  if (!user?.id) return false;
  const { data, error } = await adminClient().from('profiles').select('id, role').eq('id', user.id).maybeSingle();
  if (error) return false;
  return data?.role === 'admin';
}

function gone(err) {
  const code = Number(err?.statusCode || err?.status || 0);
  return code === 404 || code === 410;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'POST only.' });
  try {
    if (!(await allowedCaller(req))) return json(401, { error: 'Not allowed.' });
  } catch (_err) {
    console.error('send-push auth failed');
    return json(401, { error: 'Not allowed.' });
  }
  let payload = {};
  try {
    payload = await req.json();
  } catch (_err) {
    return json(400, { error: 'JSON body required.' });
  }
  const record = payload && payload.record;
  if (!record || (record.recipient_role !== 'admin' && record.recipient_role !== 'sub')) {
    return json(400, { error: 'no record in payload' });
  }
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY') || '';
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY') || '';
  if (!publicKey || !privateKey) return json(500, { error: 'Push is not configured.' });
  try {
    webpush.setVapidDetails(
      Deno.env.get('VAPID_SUBJECT') || 'mailto:office@sumaklawncare.com',
      publicKey,
      privateKey,
    );
    const supabase = adminClient();
    let query = supabase
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth_key')
      .eq('recipient_role', record.recipient_role);
    if (record.recipient_role === 'sub') {
      if (!record.recipient_sub_id) return json(200, { sent: 0, failed: 0, pruned: 0 });
      query = query.eq('recipient_sub_id', record.recipient_sub_id);
    }
    const { data: subs, error } = await query;
    if (error) {
      console.error('send-push subscriptions', error.message || error);
      return json(500, { error: 'Could not load subscriptions.' });
    }
    const notifPayload = JSON.stringify({
      title: 'Sumak Ops',
      body: String(record.message || '').slice(0, 500),
      url: '/',
      linkType: record.link_type || null,
      linkId: record.link_id || null,
    });
    let sent = 0;
    let failed = 0;
    let pruned = 0;
    for (const s of subs || []) {
      if (!s.endpoint || !s.p256dh || !s.auth_key) {
        if (s.id) await supabase.from('push_subscriptions').delete().eq('id', s.id);
        pruned++;
        continue;
      }
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth_key } },
          notifPayload,
        );
        sent++;
      } catch (err) {
        if (gone(err)) {
          await supabase.from('push_subscriptions').delete().eq('id', s.id);
          pruned++;
          continue;
        }
        failed++;
        console.error('send-push delivery', err?.statusCode || err?.message || err);
      }
    }
    if (!subs?.length) {
      console.error('send-push: no saved subscriptions for', record.recipient_role);
    }
    return json(200, { sent, failed, pruned });
  } catch (_err) {
    console.error('send-push failed');
    return json(500, { error: 'Could not send the push.' });
  }
});
