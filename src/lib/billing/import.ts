/* Builds a BillingSnapshot from a QuickBooks CSV export and the private vendor register, until the QuickBooks API app
 * is approved. The CSV needs Date, Vendor, Category and Amount columns (any order, any case); ID is optional. */
import { BILLING_CATEGORIES, type BillingCategory, type BillingSnapshot, type HubCost, type Posting, type RegisterVendor } from '../../domain/billing.ts';
import type { SeoSpend } from '../../domain/seo.ts';

/** RFC 4180 rows: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const isoDate = (raw: string): string | null => {
  const v = raw.trim();
  if (/^\d{4}-\d\d-\d\d$/.test(v)) return v;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  return m ? `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}` : null;
};
/** "$1,234.50", "(12.00)" and "-12" all parse; anything else is an error, never a silent zero. */
const amount = (raw: string): number | null => {
  const v = raw.trim().replace(/[$,\s]/g, '');
  const neg = /^\(.*\)$/.test(v);
  const n = Number(neg ? v.slice(1, -1) : v);
  return v && Number.isFinite(n) ? (neg ? -n : n) : null;
};
const category = (raw: string): BillingCategory | null => {
  const k = raw.toLowerCase().replace(/[^a-z]/g, '');
  return BILLING_CATEGORIES.find((c) => k.endsWith(c.toLowerCase().replace(/[^a-z]/g, ''))) ?? null;
};

/** Postings from the CSV. Rows outside the two watched categories are skipped and counted; bad rows throw with their line. */
export function postingsFromCsv(text: string): { postings: Posting[]; skipped: number } {
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new Error('The CSV is empty.');
  const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name);
  const at = { date: col('date'), vendor: col('vendor'), category: col('category'), amount: col('amount'), id: col('id') };
  const missing = (['date', 'vendor', 'category', 'amount'] as const).filter((k) => at[k] < 0);
  if (missing.length) throw new Error(`The CSV is missing the ${missing.join(', ')} column${missing.length > 1 ? 's' : ''}.`);
  const postings: Posting[] = [];
  let skipped = 0;
  rows.forEach((r, i) => {
    const line = i + 2;
    const cat = category(r[at.category] ?? '');
    if (!cat) { skipped++; return; }
    const date = isoDate(r[at.date] ?? '');
    const usd = amount(r[at.amount] ?? '');
    if (!date) throw new Error(`Line ${line}: "${r[at.date]}" is not a date (use YYYY-MM-DD or MM/DD/YYYY).`);
    if (usd === null) throw new Error(`Line ${line}: "${r[at.amount]}" is not an amount.`);
    const vendor = (r[at.vendor] ?? '').trim() || null;
    postings.push({ id: (at.id >= 0 && r[at.id]?.trim()) || `csv-${line}`, date, vendor, category: cat, usd });
  });
  return { postings, skipped };
}

/** The Hub's own provider costs by month, from the SEO refresh cost records. */
export function hubCostsFromSeoSpend(spend: SeoSpend[]): HubCost[] {
  const out = new Map<string, HubCost>();
  for (const s of spend) {
    const provider = s.area === 'openai' || s.area === 'anthropic' ? 'AI answer runs' : 'DataForSEO';
    const k = `${s.date.slice(0, 7)}|${provider}`;
    const row = out.get(k) ?? { month: s.date.slice(0, 7), provider, usd: 0 };
    row.usd = Math.round((row.usd + s.usd) * 100) / 100;
    out.set(k, row);
  }
  return [...out.values()].sort((a, b) => a.month.localeCompare(b.month) || a.provider.localeCompare(b.provider));
}

export function buildBillingSnapshot(register: RegisterVendor[], postings: Posting[], hubCosts: HubCost[], takenAt: string): BillingSnapshot {
  if (!postings.length) throw new Error('No postings in Software & Apps or Advertising & Marketing.');
  const dates = postings.map((p) => p.date).sort();
  return { version: 1, takenAt, source: 'quickbooks-csv', coverage: { start: dates[0]!, end: dates.at(-1)! }, register, postings, hubCosts };
}
