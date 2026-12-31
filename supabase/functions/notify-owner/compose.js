// Owner alert emails. Office only. Never include cost, margin, or sub pay.

export const OFFICE_TO = 'office@sumaklawncare.com';
export const APP_ORIGIN = 'https://warm-manatee-1de5e1.netlify.app';

const RESPONSES = new Set(['Accepted', 'Declined', 'Changes Requested']);

export function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function money(n) {
  const x = Math.round((Number(n) || 0) * 100) / 100;
  return x.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export function estimateAppUrl(estimate) {
  const number = String(estimate?.estimate_number || '').trim();
  if (number) return `${APP_ORIGIN}/estimates/${encodeURIComponent(number)}`;
  const id = String(estimate?.id || '').trim();
  if (id) return `${APP_ORIGIN}/?notif=estimate&id=${encodeURIComponent(id)}`;
  return `${APP_ORIGIN}/estimates`;
}

export function invoiceAppUrl(invoice) {
  const number = String(invoice?.invoice_number || '').trim();
  if (number) return `${APP_ORIGIN}/invoices/${encodeURIComponent(number)}`;
  const id = String(invoice?.id || '').trim();
  if (id) return `${APP_ORIGIN}/?notif=invoice&id=${encodeURIComponent(id)}`;
  return `${APP_ORIGIN}/invoices`;
}

export function parseSelectedIds(raw) {
  let value = raw;
  for (let i = 0; i < 3 && typeof value === 'string'; i++) {
    const trimmed = value.trim();
    if (!trimmed || trimmed === 'null') return [];
    try {
      value = JSON.parse(trimmed);
    } catch (_err) {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const ids = [];
  const seen = new Set();
  for (const item of value) {
    const id = String(item && typeof item === 'object' ? item.id || '' : item || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function isOptional(item) {
  return !!(item && (item.is_optional === true || item.is_optional === 'true' || item.is_optional === 1));
}

function lineTitle(item) {
  return String(item?.title || item?.description || 'Item').trim() || 'Item';
}

export function selectedItemLines(items, selectedRaw, response) {
  const chosen = new Set(parseSelectedIds(selectedRaw));
  const rows = Array.isArray(items) ? items : [];
  return rows.map((item) => {
    const optional = isOptional(item);
    const included = !optional || chosen.has(String(item.id));
    let flag = '';
    if (optional && response === 'Accepted') flag = included ? 'optional, included' : 'optional, not included';
    else if (optional) flag = 'optional';
    return {
      title: lineTitle(item),
      total: money(item?.total),
      flag,
      included: response === 'Accepted' ? included : true,
    };
  });
}

function row(label, value) {
  if (value == null || String(value).trim() === '') return '';
  return `<tr><td style="padding:6px 0;color:#8a7a6e;width:120px;vertical-align:top">${esc(label)}</td><td style="padding:6px 0;color:#3a2f28;font-weight:600">${esc(value)}</td></tr>`;
}

function wrapHtml(title, intro, rowsHtml, extraHtml, url, button) {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;background:#F3ECE4;color:#3a2f28;font-family:Arial,sans-serif;">
  <div style="max-width:560px;margin:0 auto;padding:28px 18px 40px;">
    <div style="font-size:22px;font-weight:700;color:#7B1A1A;text-align:center;">Sumak Lawncare</div>
    <div style="text-align:center;font-size:12px;color:#8a7a6e;margin:4px 0 20px;">Office alert</div>
    <div style="background:#fff;border-radius:16px;padding:22px;">
      <div style="font-size:20px;font-weight:700;margin-bottom:8px;">${esc(title)}</div>
      <div style="font-size:14px;line-height:1.5;color:#5a463c;margin-bottom:16px;">${esc(intro)}</div>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">${rowsHtml}</table>
      ${extraHtml || ''}
      <div style="margin-top:22px;">
        <a href="${esc(url)}" style="display:inline-block;background:#7B1A1A;color:#fff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:700;">${esc(button)}</a>
      </div>
    </div>
  </div>
</body>
</html>`;
}

export function composeEstimateAlert({ estimate, clientName, items }) {
  const response = String(estimate?.client_response || '').trim();
  if (!RESPONSES.has(response)) {
    throw new Error('Estimate has no client response.');
  }
  const number = String(estimate?.estimate_number || 'estimate').trim() || 'estimate';
  const name = String(clientName || '').trim() || 'Client';
  const address = String(estimate?.address || '').trim();
  const note = String(estimate?.client_note || '').trim();
  const total = money(estimate?.total);
  const url = estimateAppUrl(estimate);
  const lines = selectedItemLines(items, estimate?.client_selected_items, response);
  const subject = `Client ${response}: ${number} — ${name}`;
  const intro = `${name} ${response === 'Changes Requested' ? 'requested changes on' : response.toLowerCase()} estimate ${number}.`;
  const itemHtml = lines.length
    ? `<div style="margin-top:16px;padding-top:12px;border-top:1px solid #f2ede8;">
        <div style="font-size:12px;color:#8a7a6e;margin-bottom:8px;">${response === 'Accepted' ? 'Selected items' : 'Estimate items'}</div>
        ${lines.map((line) => `<div style="display:flex;justify-content:space-between;gap:12px;padding:6px 0;font-size:14px;${line.included ? '' : 'opacity:.6'}">
          <div>${esc(line.title)}${line.flag ? ` <span style="color:#8a6d3b;font-size:12px;">(${esc(line.flag)})</span>` : ''}</div>
          <div style="white-space:nowrap;font-weight:600;">${esc(line.total)}</div>
        </div>`).join('')}
      </div>`
    : '';
  const noteHtml = note
    ? `<div style="margin-top:14px;padding:12px;background:#faf6f0;border-radius:10px;font-size:14px;white-space:pre-wrap;">${esc(note)}</div>`
    : '';
  const html = wrapHtml(
    `Client ${response}`,
    intro,
    [
      row('Estimate', number),
      row('Client', name),
      row('Address', address),
      row('Total', total),
      row('Response', response),
    ].join(''),
    `${itemHtml}${noteHtml}`,
    url,
    'Open estimate',
  );
  const textLines = [
    intro,
    `Estimate: ${number}`,
    `Client: ${name}`,
    address ? `Address: ${address}` : '',
    `Total: ${total}`,
    `Response: ${response}`,
    note ? `Note: ${note}` : '',
    ...lines.map((line) => `- ${line.title} ${line.total}${line.flag ? ` (${line.flag})` : ''}`),
    url,
  ].filter(Boolean);
  return { to: OFFICE_TO, subject, html, text: textLines.join('\n'), url };
}

export function composeInvoicePaidAlert({ invoice, clientName }) {
  const number = String(invoice?.invoice_number || 'invoice').trim() || 'invoice';
  const name = String(clientName || '').trim() || 'Client';
  const address = String(invoice?.address || '').trim();
  const total = money(invoice?.total);
  const url = invoiceAppUrl(invoice);
  const subject = `Invoice paid: ${number} — ${name}`;
  const intro = `${name} paid invoice ${number} by card.`;
  const html = wrapHtml(
    'Invoice paid',
    intro,
    [
      row('Invoice', number),
      row('Client', name),
      row('Address', address),
      row('Total', total),
      row('Method', 'Card (Stripe)'),
    ].join(''),
    '',
    url,
    'Open invoice',
  );
  const text = [intro, `Invoice: ${number}`, `Client: ${name}`, address ? `Address: ${address}` : '', `Total: ${total}`, url]
    .filter(Boolean)
    .join('\n');
  return { to: OFFICE_TO, subject, html, text, url };
}
