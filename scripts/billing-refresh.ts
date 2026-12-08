/* Builds the billing snapshot (.billing/snapshot.json) for the subscription watch from a QuickBooks CSV export and the
 * private vendor register, until the QuickBooks API app is approved. Free and local; nothing leaves this machine.
 *
 *   npm run billing:refresh -- --postings=<export.csv> [--register=.billing/register.json]
 *   npm run snapshot -- push billing production
 *
 * The CSV needs Date, Vendor, Category and Amount columns. The register is a JSON array of vendors (see
 * src/domain/billing.ts); missing optional fields get defaults. Both stay out of git: the repository is public. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { RegisterVendor } from '../src/domain/billing.ts';
import type { SeoSnapshot } from '../src/domain/seo.ts';
import { buildBillingSnapshot, hubCostsFromSeoSpend, postingsFromCsv } from '../src/lib/billing/import.ts';
import { snapshotFile, validateSnapshot } from '../src/lib/snapshots.ts';

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const postingsPath = arg('postings');
const registerPath = arg('register') ?? '.billing/register.json';
if (!postingsPath) {
  console.error('Usage: npm run billing:refresh -- --postings=<export.csv> [--register=.billing/register.json]');
  process.exit(1);
}

const register = (JSON.parse(readFileSync(registerPath, 'utf8')) as Partial<RegisterVendor>[]).map((v): RegisterVendor => ({
  name: v.name ?? '', qbNames: v.qbNames ?? [], purpose: v.purpose ?? '', owner: v.owner ?? null, status: v.status ?? 'review',
  cycle: v.cycle ?? 'monthly', expectedUsd: v.expectedUsd ?? null, hubModule: v.hubModule ?? null, stage: v.stage ?? null,
  cancelledOn: v.cancelledOn ?? null
}));
const { postings, skipped } = postingsFromCsv(readFileSync(postingsPath, 'utf8'));
const seoFile = snapshotFile('seo');
const hubCosts = existsSync(seoFile) ? hubCostsFromSeoSpend((JSON.parse(readFileSync(seoFile, 'utf8')) as SeoSnapshot).spend ?? []) : [];

const snapshot = validateSnapshot('billing', buildBillingSnapshot(register, postings, hubCosts, new Date().toISOString()));
const out = snapshotFile('billing');
mkdirSync('.billing', { recursive: true });
writeFileSync(out, JSON.stringify(snapshot, null, 2) + '\n');
console.log(`Wrote ${out}: ${postings.length} postings (${skipped} rows outside the watched categories skipped), ` +
  `${register.length} register vendors, ${hubCosts.length} Hub cost rows${existsSync(seoFile) ? '' : ' (no .seo/snapshot.json found)'}.`);
console.log(`Coverage ${snapshot.coverage.start} to ${snapshot.coverage.end}. Publish with: npm run snapshot -- push billing production`);
