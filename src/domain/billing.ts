/* Subscription and renewal watch: what ARR pays for software and marketing tools, read from QuickBooks and checked
 * against a vendor register. Real amounts live only in the billing snapshot (S3), never in this repository. */

/** The two QuickBooks expense categories the watch reads. */
export const BILLING_CATEGORIES = ['Software & Apps', 'Advertising & Marketing'] as const;
export type BillingCategory = (typeof BILLING_CATEGORIES)[number];

export const VENDOR_STATUSES = ['keep', 'replacing', 'cancelled', 'review'] as const;
export type VendorStatus = (typeof VENDOR_STATUSES)[number];

/** Where a vendor marked `replacing` stands. */
export const REPLACEMENT_STAGES = ['building', 'in-qa', 'cancel-ready', 'cancelled'] as const;
export type ReplacementStage = (typeof REPLACEMENT_STAGES)[number];

export interface RegisterVendor {
  /** Display name, e.g. "Monday.com". */
  name: string;
  /** Every name QuickBooks uses for this vendor (matched without case or punctuation). */
  qbNames: string[];
  purpose: string;
  owner: string | null;
  status: VendorStatus;
  cycle: 'monthly' | 'annual';
  /** What one charge is expected to be, in USD. Null until someone sets it. */
  expectedUsd: number | null;
  /** The Hub module that replaces it, for vendors marked `replacing` or `cancelled`. */
  hubModule: string | null;
  stage: ReplacementStage | null;
  /** ISO date the subscription was cancelled, when it was. */
  cancelledOn: string | null;
}

/** One QuickBooks purchase, bill or expense line in a watched category. */
export interface Posting {
  /** QuickBooks transaction ID (or export row number), unique within the snapshot. */
  id: string;
  /** ISO date (YYYY-MM-DD). */
  date: string;
  /** The payee as QuickBooks has it; null for postings with no vendor. */
  vendor: string | null;
  category: BillingCategory;
  usd: number;
}

/** One month of a provider the Hub itself pays for (SerpApi, DataForSEO, AWS...). */
export interface HubCost {
  /** YYYY-MM. */
  month: string;
  provider: string;
  usd: number;
}

export interface BillingSnapshot {
  version: 1;
  takenAt: string;
  /** Where the postings came from: the QuickBooks API, or a QuickBooks CSV export until the API app is approved. */
  source: 'quickbooks-api' | 'quickbooks-csv' | 'mock';
  /** First and last posting date covered, inclusive. */
  coverage: { start: string; end: string };
  register: RegisterVendor[];
  postings: Posting[];
  hubCosts: HubCost[];
}
