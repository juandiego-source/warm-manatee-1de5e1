import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  OFFICE_TO,
  composeEstimateAlert,
  composeInvoicePaidAlert,
  parseSelectedIds,
  selectedItemLines,
} from '../supabase/functions/notify-owner/compose.js';

const estimate = {
  id: '54513eb3-a1d6-43c8-be10-13d2317eb409',
  estimate_number: 'EST-0036',
  address: '496 W Mesa Grande Ln, Boise, ID',
  total: 1870,
  client_response: 'Accepted',
  client_note: 'Please start in April',
  client_selected_items: '["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"]',
};

const items = [
  {
    id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    title: 'Spring cleanup',
    total: 1500,
    is_optional: false,
    cost: 400,
    margin_pct: 35,
  },
  {
    id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    title: 'Aeration',
    total: 370,
    is_optional: true,
    cost: 90,
    margin_pct: 40,
  },
  {
    id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
    title: 'Overseed',
    total: 220,
    is_optional: true,
    cost: 50,
    margin_pct: 45,
  },
];

function blob(mail) {
  return `${mail.subject}\n${mail.html}\n${mail.text}`;
}

test('owner estimate alert goes to the office and includes the response details', () => {
  const mail = composeEstimateAlert({ estimate, clientName: 'Lauren', items });
  const text = blob(mail);
  assert.equal(mail.to, OFFICE_TO);
  assert.equal(OFFICE_TO, 'office@sumaklawncare.com');
  assert.match(mail.subject, /Client Accepted: EST-0036/);
  assert.match(text, /Lauren/);
  assert.match(text, /496 W Mesa Grande Ln, Boise, ID/);
  assert.match(text, /\$1,870\.00/);
  assert.match(text, /Accepted/);
  assert.match(text, /Please start in April/);
  assert.match(text, /Aeration/);
  assert.match(text, /optional, included/);
  assert.match(text, /Overseed/);
  assert.match(text, /optional, not included/);
  assert.match(text, /https:\/\/warm-manatee-1de5e1\.netlify\.app\/estimates\/EST-0036/);
});

test('owner estimate alert never prints cost, margin, or sub pay', () => {
  const mail = composeEstimateAlert({ estimate, clientName: 'Lauren', items });
  const text = blob(mail);
  assert.doesNotMatch(text, /margin_pct|SECRET-MARGIN|\bprofit\b/i);
  assert.doesNotMatch(text, /sub pay/i);
  assert.doesNotMatch(text, /\$400/);
  assert.doesNotMatch(text, /\bcost\b/i);
});

test('selected item ids can arrive as a JSON string from the public form', () => {
  assert.deepEqual(parseSelectedIds('["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"]'), [
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  ]);
  const lines = selectedItemLines(items, estimate.client_selected_items, 'Accepted');
  assert.equal(lines.find((line) => line.title === 'Aeration')?.flag, 'optional, included');
  assert.equal(lines.find((line) => line.title === 'Overseed')?.flag, 'optional, not included');
});

test('declined and changes-requested alerts stay office-only', () => {
  for (const response of ['Declined', 'Changes Requested']) {
    const mail = composeEstimateAlert({
      estimate: { ...estimate, client_response: response, client_note: 'Need a lower price' },
      clientName: 'Lauren',
      items,
    });
    assert.equal(mail.to, OFFICE_TO);
    assert.match(mail.subject, new RegExp(`Client ${response}: EST-0036`));
    assert.match(blob(mail), /Need a lower price/);
  }
});

test('invoice paid alert stays office-only and links to the invoice', () => {
  const mail = composeInvoicePaidAlert({
    invoice: {
      id: '11111111-1111-1111-1111-111111111111',
      invoice_number: 'INV-0100',
      address: '496 W Mesa Grande Ln, Boise, ID',
      total: 1870,
    },
    clientName: 'Lauren',
  });
  assert.equal(mail.to, OFFICE_TO);
  assert.match(mail.subject, /Invoice paid: INV-0100/);
  assert.match(blob(mail), /https:\/\/warm-manatee-1de5e1\.netlify\.app\/invoices\/INV-0100/);
  assert.doesNotMatch(blob(mail), /margin_pct|sub pay|\bcost\b/i);
});

test('the owner alert function does not load cost or margin columns', () => {
  const src = readFileSync(new URL('../supabase/functions/notify-owner/index.ts', import.meta.url), 'utf8');
  assert.match(src, /select\('id, title, description, quantity, total, is_optional'\)/);
  assert.doesNotMatch(src, /margin_pct/);
  assert.doesNotMatch(src, /\bcost\b/);
  assert.match(src, /office@sumaklawncare.com/);
});
