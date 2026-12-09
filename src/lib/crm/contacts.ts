/* Sera's CustomerContactReport export → rows for public.sera_customers (infra/supabase/crm-contact-export.sql).
 *
 * The export has one row per customer location. Each row keeps its position within its customer as
 * location_index, so every address survives. Sera's CSV has a few quirks handled here: the invoice count is
 * formatted as money ("$ 3.00"), dates are MM/DD/YYYY with "--" for none, and some rows carry the ZIP inside the
 * city field with the state in the ZIP column. */

export const CONTACT_COLUMNS = [
  'Id', 'Status', 'Name', 'Email', 'Phone', 'Tags', 'Location Name', 'Street', 'Apt/Suite', 'City', 'State', 'Zip Code',
  'Member Status', 'Billing Address?', 'Accounting Key', '# of Invoices', 'Last Invoice', 'Total Invoiced',
  'Customer Created Date', 'Customer Public ID'
] as const;

export interface ContactRow {
  sera_customer_id: number;
  location_index: number;
  sera_public_id: string | null;
  status: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  tags: string | null;
  location_name: string | null;
  street: string | null;
  unit: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  member_status: string | null;
  is_billing_address: boolean | null;
  accounting_key: string | null;
  invoice_count: number | null;
  last_invoice_date: string | null;
  total_invoiced: number | null;
  customer_created_date: string | null;
  source_file: string;
  imported_at: string;
}

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes, CRLF or LF, optional BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (quoted) throw new Error('The CSV ends inside a quoted field.');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

const text = (v: string | undefined): string | null => {
  const t = (v ?? '').trim();
  return t === '' || t === '--' ? null : t;
};

/** MM/DD/YYYY → YYYY-MM-DD; blank or "--" → null. */
export function usDate(v: string | undefined, field: string): string | null {
  const t = text(v);
  if (t === null) return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (!m) throw new Error(`${field} is not a MM/DD/YYYY date: "${t}"`);
  const [, mo = '', d = '', y = ''] = m;
  const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const back = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(back.getTime()) || back.toISOString().slice(0, 10) !== iso) throw new Error(`${field} is not a real date: "${t}"`);
  return iso;
}

/** "$ 1,234.50", "1234.5" or "0" → number; blank → null. */
export function amount(v: string | undefined, field: string): number | null {
  const t = text(v);
  if (t === null) return null;
  const n = Number(t.replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n)) throw new Error(`${field} is not a number: "${t}"`);
  return n;
}

/** Turn the parsed CSV (header row first) into table rows. Throws on a missing column or an unreadable value. */
export function contactRows(csv: string[][], sourceFile: string, importedAt: string): ContactRow[] {
  const [header, ...body] = csv;
  if (!header) throw new Error('The contact export is empty.');
  const at = new Map(header.map((h, i) => [h.trim(), i]));
  const missing = CONTACT_COLUMNS.filter((c) => !at.has(c));
  if (missing.length) throw new Error(`The contact export is missing columns: ${missing.join(', ')}`);

  const seen = new Map<number, number>();
  return body.map((r, line) => {
    const get = (c: (typeof CONTACT_COLUMNS)[number]) => r[at.get(c)!];
    const where = `row ${line + 2}`;
    const idText = text(get('Id'));
    if (!idText || !/^\d{1,18}$/.test(idText)) throw new Error(`${where}: Id is not a customer number.`);
    const id = Number(idText);
    const index = seen.get(id) ?? 0;
    seen.set(id, index + 1);

    let city = text(get('City'));
    let state = text(get('State'));
    let zip = text(get('Zip Code'));
    // Shifted rows: "Orland Park    60462" in City, "IL" in Zip Code, State blank.
    const shifted = city ? /^(.*\S)\s+(\d{5}(?:-\d{4})?)$/.exec(city) : null;
    if (shifted && zip && /^[A-Za-z]{2}$/.test(zip) && !state) {
      state = zip.toUpperCase();
      city = shifted[1] ?? city;
      zip = shifted[2] ?? null;
    }
    if (zip && !/^\d{5}(-\d{4})?$/.test(zip)) zip = null;

    const invoices = amount(get('# of Invoices'), `${where} # of Invoices`);
    if (invoices !== null && (!Number.isInteger(invoices) || invoices < 0)) throw new Error(`${where}: # of Invoices is not a whole count.`);
    const billing = text(get('Billing Address?'))?.toLowerCase();

    return {
      sera_customer_id: id,
      location_index: index,
      sera_public_id: text(get('Customer Public ID')),
      status: text(get('Status')),
      name: text(get('Name')),
      email: text(get('Email')),
      phone: text(get('Phone')),
      tags: text(get('Tags')),
      location_name: text(get('Location Name')),
      street: text(get('Street')),
      unit: text(get('Apt/Suite')),
      city,
      state,
      zip,
      member_status: text(get('Member Status')),
      is_billing_address: billing === 'yes' ? true : billing === 'no' ? false : null,
      accounting_key: text(get('Accounting Key')),
      invoice_count: invoices,
      last_invoice_date: usDate(get('Last Invoice'), `${where} Last Invoice`),
      total_invoiced: amount(get('Total Invoiced'), `${where} Total Invoiced`),
      customer_created_date: usDate(get('Customer Created Date'), `${where} Customer Created Date`),
      source_file: sourceFile,
      imported_at: importedAt
    };
  });
}
