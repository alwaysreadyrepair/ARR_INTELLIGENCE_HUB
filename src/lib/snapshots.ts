import { readFile } from 'node:fs/promises';
import { GetBucketVersioningCommand, GetObjectCommand, PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import type { SeoSnapshot } from '../domain/seo.ts';
import type { TrafficSnapshot } from '../domain/traffic.ts';
import type { AnalyticsSnapshot, AnalyticsSummary } from '../domain/analytics.ts';
import type { RybbitSnapshot } from '../domain/rybbit.ts';
import type { ListingsSnapshot } from '../domain/listings.ts';
import type { CompetitorWatchSnapshot } from '../domain/competitor-watch.ts';
import { BILLING_CATEGORIES, REPLACEMENT_STAGES, VENDOR_STATUSES, type BillingSnapshot } from '../domain/billing.ts';

import { TRACKER_ENGINES, TRACKER_LANGUAGES, type AeoTrackerSnapshot, type TrackerAnswer } from '../domain/aeo.ts';
import { trackerCitesArr, trackerSourceUrl, TRACKER_SOURCE_LIMIT } from './seo/aeo-tracker.ts';

type Snapshots = { seo: SeoSnapshot; traffic: TrafficSnapshot; analytics: AnalyticsSnapshot; rybbit: RybbitSnapshot; aeo: AeoTrackerSnapshot; listings: ListingsSnapshot; watch: CompetitorWatchSnapshot; billing: BillingSnapshot };
export type SnapshotKind = keyof Snapshots;
export type SnapshotEnvironment = 'staging' | 'production';
export type ReadSnapshot = (kind: SnapshotKind) => Promise<unknown>;

export const snapshotFile = (kind: SnapshotKind) => `.${kind}/snapshot.json`;
export const snapshotKey = (environment: SnapshotEnvironment, kind: SnapshotKind) =>
  `${environment}/${kind}/snapshot.json`;
export const isSnapshotKind = (value: string | undefined): value is SnapshotKind =>
  value === 'seo' || value === 'traffic' || value === 'analytics' || value === 'rybbit' || value === 'aeo' || value === 'listings' || value === 'watch' || value === 'billing';

export function snapshotEnvironment(name: string): SnapshotEnvironment {
  if (name === 'staging' || name === 'production') return name;
  throw new Error('Snapshot environment must be staging or production.');
}

function parseSnapshot(raw: string, kind: SnapshotKind): unknown {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(`The ${kind} snapshot is malformed JSON.`);
  }
  if (value === null) throw new Error(`The ${kind} snapshot contains no report data.`);
  return value;
}

export function validateSnapshot<K extends SnapshotKind>(kind: K, value: unknown): Snapshots[K] {
  const snapshot = value as Record<string, unknown> | null;
  if (snapshot?.version !== 1) throw new Error(`The ${kind} snapshot version ${String(snapshot?.version)} is unsupported.`);
  // The watch keeps one takenAt per month instead of one for the file, so it is checked before the shared timestamp rule.
  if (kind === 'watch') {
    const months = (value as CompetitorWatchSnapshot).months;
    if (!Array.isArray(months) || months.some((m) => typeof m?.month !== 'string' || !/^\d{4}-\d{2}$/.test(m.month) ||
        !Array.isArray(m.competitors) || typeof m.takenAt !== 'string' || !Number.isFinite(Date.parse(m.takenAt))))
      throw new Error('The watch snapshot is invalid: months are missing or malformed.');
    return value as Snapshots[K];
  }
  if (typeof snapshot.takenAt !== 'string' || !Number.isFinite(Date.parse(snapshot.takenAt))) {
    throw new Error(`The ${kind} snapshot has an invalid takenAt timestamp.`);
  }
  if (kind === 'analytics') {
    const analytics = snapshot as unknown as AnalyticsSnapshot;
    if (typeof analytics.timeZone !== 'string' || !validSummary(analytics.current) || !validSummary(analytics.previous) ||
        typeof analytics.attributionLimited !== 'boolean' || !Array.isArray(analytics.attribution) ||
        !analytics.attribution.every((row) => typeof row?.landingPage === 'string' && typeof row.channel === 'string' && validCount(row.leads))) {
      throw new Error('The analytics snapshot is missing required report data.');
    }
    return value as Snapshots[K];
  }
  if (kind === 'rybbit') {
    if (!validRybbit(value as RybbitSnapshot)) {
      throw new Error('The rybbit snapshot has invalid coverage or attribution data.');
    }
    return value as Snapshots[K];
  }
  if (kind === 'listings') {
    const problem = listingsProblem(value as ListingsSnapshot);
    if (problem) throw new Error(`The listings snapshot is invalid: ${problem}.`);
    return value as Snapshots[K];
  }
  if (kind === 'billing') {
    const problem = billingProblem(value as BillingSnapshot);
    if (problem) throw new Error(`The billing snapshot is invalid: ${problem}.`);
    return value as Snapshots[K];
  }
  if (kind === 'aeo') {
    if (!validAeoTracker(value as AeoTrackerSnapshot)) throw new Error('The AEO snapshot is missing valid tracker data.');
    return value as Snapshots[K];
  }
  const rows = kind === 'seo'
    ? ['rankings', 'local', 'ai', 'keywords', 'competitors', 'spend']
    : ['days', 'crawlers'];
  const target = kind === 'seo'
    ? Array.isArray((snapshot.targets as Record<string, unknown> | undefined)?.keywords)
    : typeof snapshot.zone === 'string';
  if (!target || rows.some((key) => !Array.isArray(snapshot[key]))) {
    throw new Error(`The ${kind} snapshot is missing required report data.`);
  }
  return value as Snapshots[K];
}

const DIRECTORY_IDS = new Set(['google', 'yelp', 'bing', 'apple']);
function listingsProblem(s: ListingsSnapshot): string | null {
  for (const key of ['listings', 'reviews', 'history', 'competitors'] as const) if (!Array.isArray(s[key])) return `${key} is missing`;
  const bad = s.listings.findIndex((l) => typeof l?.locationId !== 'string' || !DIRECTORY_IDS.has(l.directory));
  if (bad >= 0) return `listing ${bad} has no location or an unknown directory`;
  const review = s.reviews.findIndex((r) => typeof r?.id !== 'string' || !Number.isFinite(r.rating) || !Number.isFinite(Date.parse(r.publishedAt)));
  if (review >= 0) return `review ${review} has no id, rating or date`;
  if (typeof s.cost?.searches !== 'number') return 'cost is missing';
  return null;
}

const validCount = (value: number) => Number.isSafeInteger(value) && value >= 0;
const validOptionalCount = (value: number | null) => value === null || validCount(value);
const datePattern = /^\d{4}-\d\d-\d\d$/;
const publicPath = /^\/(?:[a-zA-Z0-9._~-]+(?:\/[a-zA-Z0-9._~-]+)*)?$/;
const channelName = /^[a-zA-Z0-9][a-zA-Z0-9 &/().-]{0,79}$/;

function validTrackerAnswer(row: TrackerAnswer): boolean {
  const nonblank = (value: string) => typeof value === 'string' && value.trim().length > 0;
  if (!row || !TRACKER_ENGINES.includes(row.engine) || !TRACKER_LANGUAGES.includes(row.language) ||
      !nonblank(row.prompt) || !nonblank(row.promptId) || !nonblank(row.city) || ![1, 2, 3].includes(row.repeat)) return false;
  if (row.status === 'failed') return true;
  if (row.status !== 'answered' || !nonblank(row.model) || !nonblank(row.text) || typeof row.mentioned !== 'boolean' ||
      !Array.isArray(row.sources) || row.sources.length > TRACKER_SOURCE_LIMIT ||
      new Set(row.sources).size !== row.sources.length || !row.sources.every(trackerSourceUrl)) return false;
  return row.engine === 'gemini' ? row.cited === null && row.sources.length === 0 : row.cited === trackerCitesArr(row.sources);
}

/** The first problem in a billing snapshot, or null when it is valid. Names the record so a bad export is fixable. */
export function billingProblem(s: BillingSnapshot): string | null {
  const day = (v: unknown) => typeof v === 'string' && datePattern.test(v);
  const money = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
  if (!['quickbooks-api', 'quickbooks-csv', 'mock'].includes(s.source)) return `unknown source "${String(s.source)}"`;
  if (!day(s.coverage?.start) || !day(s.coverage?.end) || s.coverage.start > s.coverage.end) return 'invalid coverage dates';
  if (!Array.isArray(s.register) || !Array.isArray(s.postings) || !Array.isArray(s.hubCosts)) return 'register, postings or hubCosts is not a list';
  for (const [i, v] of s.register.entries()) {
    const bad = !v || !text(v.name) ? 'name' : !Array.isArray(v.qbNames) || !v.qbNames.every(text) ? 'qbNames'
      : typeof v.purpose !== 'string' ? 'purpose' : !VENDOR_STATUSES.includes(v.status) ? 'status'
      : v.cycle !== 'monthly' && v.cycle !== 'annual' ? 'cycle' : v.expectedUsd !== null && !money(v.expectedUsd) ? 'expectedUsd'
      : v.stage !== null && !REPLACEMENT_STAGES.includes(v.stage) ? 'stage' : v.cancelledOn !== null && !day(v.cancelledOn) ? 'cancelledOn' : null;
    if (bad) return `register vendor ${i + 1} (${v?.name ?? '?'}) has an invalid ${bad}`;
  }
  const ids = new Set<string>();
  for (const p of s.postings) {
    const bad = !p || !text(p.id) ? 'id' : ids.has(p.id) ? 'id (duplicate)' : !day(p.date) ? 'date'
      : p.vendor !== null && !text(p.vendor) ? 'vendor' : !BILLING_CATEGORIES.includes(p.category) ? 'category' : !money(p.usd) ? 'amount' : null;
    if (bad) return `posting ${p?.id ?? '?'} has an invalid ${bad}`;
    ids.add(p.id);
  }
  const h = s.hubCosts.find((h) => !h || !/^\d{4}-\d\d$/.test(h.month) || !text(h.provider) || !money(h.usd));
  return h ? `Hub cost ${h?.month ?? '?'} ${h?.provider ?? '?'} is invalid` : null;
}

function validAeoTracker({ runs, access }: AeoTrackerSnapshot) {
  const timestamp = (value: string) => typeof value === 'string' && Number.isFinite(Date.parse(value));
  const httpStatus = (value: number | null) => value === null || Number.isInteger(value) && value >= 100 && value <= 599;
  return Array.isArray(runs) && runs.every((run) => run && timestamp(run.date) && Array.isArray(run.answers) &&
    run.answers.length > 0 && run.answers.every(validTrackerAnswer) &&
    new Set(run.answers.map(({ engine, language, promptId, repeat }) => JSON.stringify([engine, language, promptId, repeat]))).size === run.answers.length) &&
    (access === null || !!access && timestamp(access.date) && Array.isArray(access.crawlers) && Array.isArray(access.readiness) &&
      access.crawlers.every((row) => row && typeof row.path === 'string' && typeof row.agent === 'string' && httpStatus(row.status) &&
        httpStatus(row.browserStatus) && ['reachable', 'restricted', 'inconclusive', 'site-unavailable'].includes(row.outcome)) &&
      access.readiness.every((row) => row && typeof row.label === 'string' && ['found', 'missing', 'inconclusive'].includes(row.outcome)));
}

function validRybbit(report: RybbitSnapshot) {
  const { coverage } = report;
  if (typeof coverage?.start !== 'string' || typeof coverage.end !== 'string') return false;
  const start = Date.parse(coverage.start);
  const end = Date.parse(coverage.end);
  return Object.keys(report).length === 4 && Object.keys(coverage).length === 2 &&
    start < end && end <= Date.parse(report.takenAt) && Array.isArray(report.attribution) &&
    report.attribution.every((row) => row && Object.keys(row).length === 4 &&
      (row.landingPage === null || (typeof row.landingPage === 'string' && publicPath.test(row.landingPage))) &&
      (row.channel === null || (typeof row.channel === 'string' && channelName.test(row.channel))) &&
      validCount(row.bookingSessions) && validCount(row.contactSessions) && row.bookingSessions + row.contactSessions > 0);
}

function validPeriod(period: AnalyticsSummary['period'] | undefined) {
  return typeof period?.start === 'string' && datePattern.test(period.start) &&
    typeof period.end === 'string' && datePattern.test(period.end) && period.start <= period.end;
}

function validSummary(summary: AnalyticsSummary | undefined) {
  if (!summary || !validPeriod(summary.period) || !validOptionalCount(summary.sessions) || !validOptionalCount(summary.engagedSessions) ||
      typeof summary.limited !== 'boolean') return false;
  const { leads, calls } = summary;
  return (leads === null || Boolean(leads && validPeriod(leads.period) && validCount(leads.count) &&
    (leads.sessionRate === null || (Number.isFinite(leads.sessionRate) && leads.sessionRate >= 0 && leads.sessionRate <= 1)))) &&
    (calls === null || Boolean(calls && validPeriod(calls.period) && validCount(calls.count)));
}

export function decodeSnapshot<K extends SnapshotKind>(kind: K, raw: string): Snapshots[K] {
  return validateSnapshot(kind, parseSnapshot(raw, kind));
}

let sharedS3: S3Client | undefined;

export function createSnapshotS3(bucket: string | undefined, client?: S3Client) {
  if (!bucket?.trim()) throw new Error('S3 snapshot storage is not configured. Set SNAPSHOT_BUCKET.');
  const Bucket = bucket.trim();
  const s3 = client ?? (sharedS3 ??= new S3Client({ maxAttempts: 2 }));
  return {
    bucket: Bucket,
    async get(Key: string, VersionId?: string) {
      try {
        const object = await s3.send(new GetObjectCommand({ Bucket, Key, VersionId }), { abortSignal: AbortSignal.timeout(15_000) });
        const raw = await object.Body?.transformToString();
        if (raw === undefined || !object.ETag) throw new Error('Missing body or ETag.');
        return { raw, etag: object.ETag, versionId: object.VersionId };
      } catch (error) {
        if (error instanceof S3ServiceException && (error.name === 'NoSuchKey' || (VersionId && error.name === 'NoSuchVersion'))) {
          return null;
        }
        throw snapshotS3Error('read', error);
      }
    },
    async put(Key: string, raw: string, previousEtag: string | null) {
      try {
        const versioning = await s3.send(new GetBucketVersioningCommand({ Bucket }), { abortSignal: AbortSignal.timeout(15_000) });
        if (versioning.Status !== 'Enabled') throw new Error('Snapshot bucket versioning must be enabled.');
        const result = await s3.send(new PutObjectCommand({
          Bucket, Key, Body: raw, ContentType: 'application/json',
          ...(previousEtag === null ? { IfNoneMatch: '*' } : { IfMatch: previousEtag })
        }), { abortSignal: AbortSignal.timeout(60_000) });
        if (!result.ETag) throw new Error('S3 returned no ETag. Pull the live snapshot before retrying.');
        return { etag: result.ETag, versionId: result.VersionId };
      } catch (error) {
        if (error instanceof S3ServiceException && [409, 412].includes(error.$metadata.httpStatusCode ?? 0)) {
          throw new Error('The live snapshot changed since the pull. Pull it and refresh again before publishing.', { cause: error });
        }
        throw snapshotS3Error('publish', error);
      }
    }
  };
}

function snapshotS3Error(action: string, error: unknown) {
  const detail = error instanceof S3ServiceException ? error.name : error instanceof Error ? error.message : 'unexpected error';
  return new Error(`Could not ${action} S3 snapshot: ${detail}`, { cause: error });
}

export function createSnapshotReader(env: Record<string, string | undefined>): ReadSnapshot {
  return async (kind) => {
    if (env.SNAPSHOT_STORE === 'local' && !env.ECS_CONTAINER_METADATA_URI_V4) {
      const raw = await readFile(snapshotFile(kind), 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      return raw === null ? null : parseSnapshot(raw, kind);
    }
    const environment = snapshotEnvironment(env.SNAPSHOT_ENVIRONMENT ?? 'production');
    const current = await createSnapshotS3(env.SNAPSHOT_BUCKET).get(snapshotKey(environment, kind));
    return current === null ? null : parseSnapshot(current.raw, kind);
  };
}
