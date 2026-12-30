// Sumak Ops — email the office when a client responds to an estimate,
// or when Stripe marks an invoice paid.
//
// Deploy (from a machine logged into the Supabase CLI):
//   supabase functions deploy notify-owner --project-ref nrnnpprcshkgroghhbro --no-verify-jwt
//
// The gateway JWT check stays off so the database trigger can call this
// with x-cron-secret when Vault has cron_secret. A service role Bearer
// token is also accepted. This function emails only office@sumaklawncare.com.
// It never emails a client.
//
// RESEND_API_KEY is the same secret send-email uses.
// From address: Sumak Lawncare <office@sumaklawncare.com>
//
// Body: { kind: 'estimate_response', estimate_id }
//    or { kind: 'invoice_paid', invoice_id }

import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  OFFICE_TO,
  composeEstimateAlert,
  composeInvoicePaidAlert,
} from './compose.js';

const FROM = 'Sumak Lawncare <office@sumaklawncare.com>';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

function timingSafeEqual(a: string, b: string) {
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

function bearer(req: Request) {
  const header = req.headers.get('Authorization') || '';
  return header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
}

function allowedCaller(req: Request) {
  const cron = Deno.env.get('CRON_SECRET') || '';
  const presented = req.headers.get('x-cron-secret') || '';
  if (cron && presented && timingSafeEqual(presented, cron)) return true;
  const token = bearer(req);
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  return !!(token && service && timingSafeEqual(token, service));
}

function cleanId(value: unknown) {
  const id = String(value || '').trim();
  return UUID.test(id) ? id : '';
}

async function alreadySent(admin: ReturnType<typeof adminClient>, kind: string, estimateId: string | null, invoiceId: string | null) {
  let query = admin
    .from('email_events')
    .select('resend_id, status')
    .eq('kind', kind)
    .order('sent_at', { ascending: false })
    .limit(5);
  query = invoiceId ? query.eq('invoice_id', invoiceId) : query.eq('estimate_id', estimateId);
  const { data, error } = await query;
  if (error) {
    console.error('owner alert lookup', error.message);
    return null;
  }
  return (data || []).find((row) => row?.resend_id && row.status !== 'bounced' && row.status !== 'complained') || null;
}

async function rememberOfficeEmail(
  admin: ReturnType<typeof adminClient>,
  row: {
    resendId: string;
    kind: string;
    estimateId: string | null;
    invoiceId: string | null;
    subject: string;
  },
) {
  // Insert the tracking row directly. record_outgoing_email would rewrite
  // estimates.sent_at / invoices.sent_at, which are the client-send stamps.
  const { error } = await admin.from('email_events').insert({
    resend_id: row.resendId,
    kind: row.kind,
    estimate_id: row.estimateId,
    invoice_id: row.invoiceId,
    to_addresses: [OFFICE_TO],
    cc_addresses: [],
    subject: row.subject,
    sent_at: new Date().toISOString(),
    status: 'sent',
    status_at: new Date().toISOString(),
  });
  if (error) console.error('owner alert was not saved', error.message);
}

async function sendOfficeEmail(mail: { to: string; subject: string; html: string; text: string }, idempotencyKey: string) {
  if (mail.to !== OFFICE_TO) throw new Error('Owner alerts can only go to the office.');
  const resendKey = Deno.env.get('RESEND_API_KEY') || '';
  if (!resendKey) throw new Error('Email is not configured.');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey.slice(0, 256),
    },
    body: JSON.stringify({
      from: FROM,
      to: [OFFICE_TO],
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    }),
  });
  const text = await res.text();
  let data: { id?: string; message?: string; error?: string } = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch (_err) {
    data = {};
  }
  if (res.status === 409) return { id: '', already: true };
  if (!res.ok || data.error || !data.id) {
    const detail = data.message || data.error || text || 'Resend rejected the email.';
    throw new Error(String(detail).slice(0, 240));
  }
  return { id: String(data.id), already: false };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'POST only.' });
  if (!allowedCaller(req)) return json(401, { error: 'Not allowed.' });
  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch (_err) {
    return json(400, { error: 'JSON body required.' });
  }
  const kind = String(body.kind || '').trim();
  try {
    const admin = adminClient();
    if (kind === 'estimate_response') {
      const estimateId = cleanId(body.estimate_id);
      if (!estimateId) return json(400, { error: 'estimate_id required.' });
      const prior = await alreadySent(admin, 'estimate_response', estimateId, null);
      if (prior) return json(200, { id: prior.resend_id, already: true });
      const { data: estimate, error } = await admin
        .from('estimates')
        .select('id, estimate_number, customer_id, address, total, client_response, client_response_at, client_note, client_selected_items')
        .eq('id', estimateId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!estimate) return json(404, { error: 'Estimate not found.' });
      if (!estimate.client_response) return json(409, { error: 'Estimate has no client response.' });
      let clientName = '';
      if (estimate.customer_id) {
        const { data: customer } = await admin.from('customers').select('name').eq('id', estimate.customer_id).maybeSingle();
        clientName = customer?.name || '';
      }
      const { data: items, error: itemError } = await admin
        .from('estimate_items')
        .select('id, title, description, quantity, total, is_optional')
        .eq('estimate_id', estimateId);
      if (itemError) throw new Error(itemError.message);
      const mail = composeEstimateAlert({ estimate, clientName, items: items || [] });
      const stamp = String(estimate.client_response_at || estimate.id);
      const sent = await sendOfficeEmail(mail, `owner-estimate/${estimate.id}/${stamp}`);
      if (sent.id) {
        await rememberOfficeEmail(admin, {
          resendId: sent.id,
          kind: 'estimate_response',
          estimateId,
          invoiceId: null,
          subject: mail.subject,
        });
      }
      return json(200, { id: sent.id || null, already: sent.already, to: OFFICE_TO });
    }
    if (kind === 'invoice_paid') {
      const invoiceId = cleanId(body.invoice_id);
      if (!invoiceId) return json(400, { error: 'invoice_id required.' });
      const prior = await alreadySent(admin, 'invoice_paid', null, invoiceId);
      if (prior) return json(200, { id: prior.resend_id, already: true });
      const { data: invoice, error } = await admin
        .from('invoices')
        .select('id, invoice_number, customer_id, address, total, status, payment_method, payment_reference')
        .eq('id', invoiceId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!invoice) return json(404, { error: 'Invoice not found.' });
      if (invoice.status !== 'Paid') return json(409, { error: 'Invoice is not paid.' });
      let clientName = '';
      if (invoice.customer_id) {
        const { data: customer } = await admin.from('customers').select('name').eq('id', invoice.customer_id).maybeSingle();
        clientName = customer?.name || '';
      }
      const mail = composeInvoicePaidAlert({ invoice, clientName });
      const stamp = String(invoice.payment_reference || invoice.id);
      const sent = await sendOfficeEmail(mail, `owner-invoice/${invoice.id}/${stamp}`);
      if (sent.id) {
        await rememberOfficeEmail(admin, {
          resendId: sent.id,
          kind: 'invoice_paid',
          estimateId: null,
          invoiceId,
          subject: mail.subject,
        });
      }
      return json(200, { id: sent.id || null, already: sent.already, to: OFFICE_TO });
    }
    return json(400, { error: 'Unknown alert kind.' });
  } catch (err) {
    console.error('notify-owner', err instanceof Error ? err.message : err);
    return json(500, { error: 'Owner email was not sent.' });
  }
});
