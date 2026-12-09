import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contactRows, parseCsv, usDate, CONTACT_COLUMNS, type ContactRow } from './contacts.ts';

const header = CONTACT_COLUMNS.join(',');
const line = (o: Partial<Record<(typeof CONTACT_COLUMNS)[number], string>>) =>
  CONTACT_COLUMNS.map((c) => {
    const v = o[c] ?? '';
    return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(',');

test('contacts: parses quoted CSV fields, BOM and CRLF', () => {
  const rows = parseCsv('﻿a,b,c\r\n"x, y","say ""hi""","two\nlines"\r\n');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['x, y', 'say "hi"', 'two\nlines']]);
  assert.throws(() => parseCsv('a,"open'), /inside a quoted field/);
});

test('contacts: one row per location, with money-formatted counts, US dates and shifted ZIPs', () => {
  const csv = parseCsv([
    header,
    line({ Id: '42', Name: 'A, Customer', Street: '1 Main St', City: 'Chicago', State: 'IL', 'Zip Code': '60601', 'Billing Address?': 'Yes',
      '# of Invoices': '$ 3.00', 'Last Invoice': '11/02/2026', 'Total Invoiced': '1250.5', 'Customer Created Date': '1/5/2024', 'Member Status': 'Current', 'Customer Public ID': 'cust_AbCd1234' }),
    line({ Id: '42', Street: '9 Side Ave', City: 'Orland Park    60462', 'Zip Code': 'IL', 'Billing Address?': 'No',
      '# of Invoices': '$ 0.00', 'Last Invoice': '--', 'Total Invoiced': '0', 'Customer Created Date': '01/05/2024', 'Customer Public ID': 'cust_AbCd1234' }),
    line({ Id: '7', 'Zip Code': '', '# of Invoices': '$ 1.00', 'Customer Created Date': '12/31/2025' })
  ].join('\n'));
  const rows = contactRows(csv, 'export.csv', '2026-12-09T19:00:00Z');
  assert.deepEqual(rows.map((r) => [r.sera_customer_id, r.location_index]), [[42, 0], [42, 1], [7, 0]]);
  const [a, b, c] = rows as [ContactRow, ContactRow, ContactRow];
  assert.equal(a.name, 'A, Customer');
  assert.equal(a.invoice_count, 3);
  assert.equal(a.total_invoiced, 1250.5);
  assert.equal(a.last_invoice_date, '2026-11-02');
  assert.equal(a.customer_created_date, '2024-01-05');
  assert.equal(a.is_billing_address, true);
  assert.deepEqual([b.city, b.state, b.zip, b.last_invoice_date], ['Orland Park', 'IL', '60462', null]);
  assert.equal(c.zip, null);
});

test('contacts: refuses a missing column, a bad id or an impossible date', () => {
  assert.throws(() => contactRows(parseCsv('Id,Name\n1,x'), 'f', 't'), /missing columns/);
  assert.throws(() => contactRows(parseCsv(`${header}\n${line({ Id: 'abc' })}`), 'f', 't'), /row 2: Id/);
  assert.throws(() => usDate('02/30/2026', 'Created'), /not a real date/);
  assert.throws(() => contactRows(parseCsv(`${header}\n${line({ Id: '1', '# of Invoices': '$ 2.50' })}`), 'f', 't'), /whole count/);
});
