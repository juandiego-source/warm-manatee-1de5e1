// Sumak Ops — file a job photo for the office automation.
//
// This does not send email. A direct call with job_id and kind compresses
// the image and writes storage plus a job_photos row. A call with stage:true,
// or with a work-order / address match, only stores a pending photo. An admin
// files that photo in the app. Nothing is emailed from here.
//
// Auth is the OFFICE_PHOTO_UPLOAD_SECRET header, not a user JWT and not the
// service role key. Deploy with the gateway JWT check OFF (config.toml).
// Set the secret with the CLI. Do not put the value in git or in logs.
//
//   openssl rand -base64 32
//   supabase secrets set OFFICE_PHOTO_UPLOAD_SECRET=<that value> --project-ref nrnnpprcshkgroghhbro
//   supabase functions deploy office-upload-job-photo --project-ref nrnnpprcshkgroghhbro
//
// Header: x-sumak-upload-secret: <the secret>
// Body (file onto a job):
//   { "job_id", "kind": "before"|"after"|"other", "image_base64", "content_type"? }
// Body (hold for the office):
//   { "stage": true, "kind", "image_base64",
//     "suggested_job_id"?, "match_via": "work_order"|"address", "match_label"?,
//     "source_note"? }
// A match_via, match_label, or suggested_job_id always stages, even if job_id
// is also set. job_id is then only a suggestion.
// Image: a JPEG the caller already resized to about 1600px, at most 12 MB.
// The function checks the secret first, then the MIME type, JPEG magic bytes,
// and the size. It stores those bytes. It does not decode, and it does not
// import a remote or native image library. PNG is rejected.
// A missing or wrong secret returns 401.
// Rate limit: 8 requests a minute and 30 every 10 minutes.
//
// Redeploy only this function:
//   supabase functions deploy office-upload-job-photo --no-verify-jwt --project-ref nrnnpprcshkgroghhbro
// Do not redeploy send-email for this.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { escapeIlike } from '../_shared/photo-pack.js';
import { acceptStoredJpeg } from '../_shared/photo-image.js';
import { performPhotoUpload } from './logic.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sumak-upload-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

function adminClient() {
  const url = Deno.env.get('SUPABASE_URL') || '';
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function oneJob(client, column, value) {
  const pattern = escapeIlike(String(value || '').trim());
  if (!pattern) return null;
  const { data, error } = await client
    .from('jobs')
    .select('id, job_number')
    .is('deleted_at', null)
    .ilike(column, pattern)
    .limit(2);
  if (error) throw new Error('job lookup failed');
  if (!data || data.length !== 1) return null;
  return data[0];
}

function makeDeps(client) {
  return {
    async countAttempts(windowMs) {
      const since = new Date(Date.now() - windowMs).toISOString();
      const { count, error } = await client
        .from('photo_upload_attempts')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', since);
      if (error) throw new Error('rate limit unavailable');
      return count || 0;
    },
    async recordAttempt() {
      const { error } = await client.from('photo_upload_attempts').insert({});
      if (error) throw new Error('rate limit unavailable');
    },
    async purgeOldAttempts() {
      const cutoff = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
      await client.from('photo_upload_attempts').delete().lt('created_at', cutoff);
    },
    async compress(bytes) {
      return acceptStoredJpeg(bytes);
    },
    async newId() {
      return crypto.randomUUID();
    },
    async jobById(id) {
      const { data, error } = await client
        .from('jobs')
        .select('id, job_number')
        .eq('id', id)
        .is('deleted_at', null)
        .maybeSingle();
      if (error) throw new Error('job lookup failed');
      return data || null;
    },
    jobByNumber(label) {
      return oneJob(client, 'job_number', label);
    },
    jobByAddress(label) {
      return oneJob(client, 'address', label);
    },
    async putObject(path, bytes) {
      const { error } = await client.storage.from('job-photos').upload(path, new Blob([bytes], { type: 'image/jpeg' }), {
        contentType: 'image/jpeg',
        upsert: false,
      });
      if (error) throw new Error('storage upload failed');
    },
    async removeObject(path) {
      await client.storage.from('job-photos').remove([path]);
    },
    publicUrl(path) {
      const { data } = client.storage.from('job-photos').getPublicUrl(path);
      return data.publicUrl;
    },
    async insertJobPhoto(row) {
      const { data, error } = await client.from('job_photos').insert(row).select('id').single();
      if (error || !data) throw new Error('photo row failed');
      return data;
    },
    async insertPending(row) {
      const { error } = await client.from('pending_job_photos').insert(row);
      if (error) throw new Error('pending row failed');
    },
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  let body = null;
  if (req.method === 'POST') {
    try {
      body = await req.json();
    } catch (_err) {
      return json(400, { error: 'JSON body required.' });
    }
  }
  const client = adminClient();
  const result = await performPhotoUpload({
    method: req.method,
    headerSecret: req.headers.get('x-sumak-upload-secret') || '',
    expectedSecret: Deno.env.get('OFFICE_PHOTO_UPLOAD_SECRET') || '',
    body,
    deps: client ? makeDeps(client) : null,
  });
  return json(result.status, result.payload);
});
