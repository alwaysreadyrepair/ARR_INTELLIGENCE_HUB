/* Synthetic billing snapshot for the subscription watch. Anchored to "today": twelve full months ending last month.
 * ONLY src/repositories/mock/* may import this file.
 *
 * Every amount is invented. The repository is public, so ARR's real QuickBooks figures never go here; they arrive
 * only in the S3 billing snapshot. The vendors are chosen so every flag the page can raise appears once. */

import type { BillingSnapshot, HubCost, Posting, RegisterVendor } from '../../domain/billing.ts';

type Plan = Omit<RegisterVendor, 'qbNames' | 'owner' | 'cancelledOn' | 'stage' | 'hubModule'> & Partial<RegisterVendor>;

const REGISTER: Plan[] = [
  { name: 'Sera', purpose: 'Field service and dispatch', status: 'keep', cycle: 'monthly', expectedUsd: 1500 },
  { name: 'Semrush', purpose: 'SEO tracking', status: 'replacing', cycle: 'monthly', expectedUsd: 600, hubModule: 'SEO & AEO', stage: 'in-qa', qbNames: ['SemRush Inc'] },
  { name: 'Yext', purpose: 'Listings management', status: 'replacing', cycle: 'annual', expectedUsd: 500, hubModule: 'Reviews and listings', stage: 'building' },
  { name: 'Monday.com', purpose: 'Project management', status: 'replacing', cycle: 'annual', expectedUsd: 3000, hubModule: 'Work lists', stage: 'building', qbNames: ['Monday.Com'] },
  { name: 'Broccoli.Ai', purpose: 'AI call answering', status: 'keep', cycle: 'monthly', expectedUsd: 900 },
  { name: 'Klaviyo', purpose: 'Email marketing', status: 'keep', cycle: 'monthly', expectedUsd: 150 },
  { name: 'Podium', purpose: 'Texting and review requests', status: 'keep', cycle: 'monthly', expectedUsd: 150 },
  { name: 'SmartAC', purpose: 'HVAC service app', status: 'cancelled', cycle: 'monthly', expectedUsd: 600, hubModule: 'Clients', stage: 'cancelled' },
  { name: 'Conduit', purpose: 'Unknown', status: 'review', cycle: 'monthly', expectedUsd: null }
];

const pad = (n: number) => String(n).padStart(2, '0');

export function mockBillingSnapshot(now: Date): BillingSnapshot {
  // Twelve full months ending with last month.
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12 + i, 1));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
  });
  const lastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)).getUTCDate();
  const postings: Posting[] = [];
  const post = (i: number, day: number, vendor: string | null, usd: number, category: Posting['category'] = 'Software & Apps') =>
    postings.push({ id: `mock-${postings.length + 1}`, date: `${months[i]}-${pad(day)}`, vendor, category, usd });

  months.forEach((_, i) => {
    post(i, 3, 'Sera', 1500);
    post(i, 5, i < 6 ? 'Semrush' : 'SemRush Inc', i < 7 ? 600 : 640);
    post(i, 9, 'Broccoli.Ai', i === 11 ? 1050 : 900);
    post(i, 12, 'Klaviyo', 150, 'Advertising & Marketing');
    if (i !== 11) post(i, 14, 'Podium', 150, 'Advertising & Marketing');
    post(i, 20, 'Conduit', 250);
    if (i < 3 || i === 9) post(i, 18, 'SmartAC', 600);
    if (i % 4 === 1) post(i, 27, null, 40 + i * 5);
  });
  // Annual charges: Monday.com a year ago less about 20 days (renewal coming up), Yext later in the year.
  post(0, Math.min(now.getUTCDate() + 20, 28), 'Monday.Com', 3000);
  post(2, 2, 'Yext', 500, 'Advertising & Marketing');
  // A payee nobody has registered.
  post(10, 22, 'Fieldpulse Inc', 89);
  post(11, 22, 'Fieldpulse Inc', 89);

  const register: RegisterVendor[] = REGISTER.map((v) => ({
    owner: 'Jason', qbNames: [], hubModule: null, stage: null, cancelledOn: null, ...v
  }));
  register.find((v) => v.name === 'SmartAC')!.cancelledOn = `${months[3]}-01`;

  const hubCosts: HubCost[] = months.flatMap((month, i) => [
    { month, provider: 'AWS', usd: 120 + i * 6 },
    { month, provider: 'SerpApi', usd: i < 8 ? 0 : 75 },
    { month, provider: 'DataForSEO', usd: 35 },
    { month, provider: 'AI answer runs', usd: 18 + (i % 3) * 4 }
  ]).filter((h) => h.usd > 0);

  return {
    version: 1,
    takenAt: new Date(now.getTime() - 5 * 3_600_000).toISOString(),
    source: 'mock',
    coverage: { start: `${months[0]}-01`, end: `${months[11]}-${pad(lastDay)}` },
    register,
    postings,
    hubCosts
  };
}
