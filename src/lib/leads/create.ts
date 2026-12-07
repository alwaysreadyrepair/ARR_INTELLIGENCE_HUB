import { createHash, randomUUID } from 'node:crypto';
import type { Role } from '../session.ts';

export const LEAD_SOURCES = { hub: 'ARR Hub', website_form: 'Website contact form' } as const;
export type LeadSource = keyof typeof LEAD_SOURCES;
export type LeadAnalytics = 'pending' | 'reserved' | 'attempting' | 'accepted' | 'uncertain' | 'skipped';

interface LeadDraft {
  id: string;
  name: string;
  email: string;
  phone: string;
  source: LeadSource;
  websiteSubmissionId?: string;
}

export interface Lead extends LeadDraft {
  createdBy: string;
  createdAt: string;
  analytics: LeadAnalytics;
}

export interface LeadStore {
  createOrRead(lead: Lead): Promise<Lead>;
  claim(id: string, token: string, now: number, until: number): Promise<boolean>;
  begin(id: string, token: string, now: number): Promise<boolean>;
  recoverable(now: number): Promise<string[]>;
  finish(id: string, status: 'accepted' | 'uncertain'): Promise<void>;
  recent(before?: string): Promise<Lead[]>;
}

export const LEADS_PER_PAGE = 25;
export const newLeadId = (now: Date) => `${now.toISOString()}_${randomUUID()}`;
export const isLeadId = (id: string) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z_[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
export const canManageLeads = (role: Role) => role === 'operator' || role === 'admin';

export function parseLeadForm(form: FormData): { ok: true; lead: LeadDraft } | { ok: false; error: string } {
  const field = (name: string) => {
    const entries = form.getAll(name);
    return entries.length === 1 && typeof entries[0] === 'string' ? entries[0].trim() : '';
  };
  const id = field('id');
  const name = field('name');
  const email = field('email');
  const phone = field('phone');
  const source = field('source');
  const websiteSubmissionId = field('websiteSubmissionId');
  if (!isLeadId(id)) return { ok: false, error: 'Reload the page to start a new lead form.' };
  if (source !== 'hub' && source !== 'website_form') return { ok: false, error: 'Select the original lead source.' };
  if (websiteSubmissionId && !/^[\w-]{1,128}$/.test(websiteSubmissionId)) return { ok: false, error: 'Enter a valid website submission ID.' };
  if (!name || name.length > 120 || /[\p{Cc}]/u.test(name)) return { ok: false, error: 'Enter a name with up to 120 characters.' };
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return { ok: false, error: 'Enter a valid email address.' };
  if (phone && (phone.length > 40 || !/^\+?[\d(). -]+(?:(?:\s*(?:x|ext\.?|#)\s*)\d+)?$/i.test(phone) || phone.replace(/\D/g, '').length < 7)) {
    return { ok: false, error: 'Enter a valid phone number.' };
  }
  if (!email && !phone) return { ok: false, error: 'Enter an email address or phone number.' };
  return { ok: true, lead: { id, name, email, phone, source: websiteSubmissionId ? 'website_form' : source,
    ...(websiteSubmissionId && { websiteSubmissionId }) } };
}

export class UsedLeadId extends Error {
  constructor() { super('This lead form was already used. Reload to start a new lead.'); }
}

export function websiteContactKeys(lead: Pick<LeadDraft, 'name' | 'email' | 'phone'>): string[] {
  const name = lead.name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  const email = lead.email.trim().toLowerCase();
  const digits = lead.phone.split(/x|ext\.?|#/i)[0]?.replace(/\D/g, '') ?? '';
  const phone = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  const normalized = [email && ['email', email], phone && ['phone', phone]].filter(Boolean);
  return normalized.map(value => createHash('sha256').update(JSON.stringify([name, value])).digest('hex'));
}

const LEASE_MS = 90_000;

async function deliver(store: LeadStore, id: string, send: () => Promise<void>, clock: () => number) {
  const token = randomUUID();
  const time = clock();
  try {
    if (!await store.claim(id, token, time, time + LEASE_MS)) return undefined;
    if (!await store.begin(id, token, clock())) return undefined;
  } catch {
    console.warn('Could not start GA4 delivery for a saved Hub lead.');
    return undefined;
  }

  let result: 'accepted' | 'uncertain';
  try {
    await send();
    result = 'accepted';
  } catch {
    result = 'uncertain';
  }
  try {
    await store.finish(id, result);
  } catch {
    console.warn('Could not record the GA4 response for a saved Hub lead.');
    return 'attempting' as const;
  }
  return result;
}

export async function recoverLeadDeliveries(store: LeadStore, send: () => Promise<void>, clock = Date.now) {
  for (const id of await store.recoverable(clock())) await deliver(store, id, send, clock);
}

export async function createLead(store: LeadStore, draft: LeadDraft, createdBy: string, now: Date, send?: () => Promise<void>): Promise<Lead> {
  const saved = await store.createOrRead({
    ...draft, createdBy, createdAt: now.toISOString(), analytics: draft.source === 'website_form' ? 'skipped' : 'pending'
  });
  if (saved.id !== draft.id && saved.source === 'website_form') return saved;
  if (saved.createdBy !== createdBy || saved.name !== draft.name || saved.email !== draft.email || saved.phone !== draft.phone ||
    saved.source !== draft.source || saved.websiteSubmissionId !== draft.websiteSubmissionId) {
    throw new UsedLeadId();
  }
  if (saved.source === 'website_form' || (saved.analytics !== 'pending' && saved.analytics !== 'reserved') || !send) return saved;
  const analytics = await deliver(store, saved.id, send, Date.now);
  return analytics ? { ...saved, analytics } : saved;
}
