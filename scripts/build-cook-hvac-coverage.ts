import { writeFile } from 'node:fs/promises';
import { normalizeCookPin } from '../src/lib/cook-permits.ts';
import { isCalendarDate, MUNICIPAL_HVAC_FEEDS, type MunicipalHvacFeed, type PermitCount } from '../src/lib/municipal-hvac-coverage.ts';
import { normalizeDuPagePin } from '../src/lib/naperville-permits.ts';
import { publishedPermitKind } from '../src/lib/permit-snapshot.ts';
import { createSnapshotS3, snapshotEnvironment } from '../src/lib/snapshots.ts';

interface Manifest { version: number; release: string; dataAsOf: string; prefixes: string[]; issuedSince?: string; issuedThrough?: string }
interface ZipCoverage { id: string; homes_indexed: number | string }
interface Parcel { property_key: string; parcel_id: string | null; territory_id: string | null }
type Status = { snapshot_rows: number | string; last_refreshed_at: string | null };

const PAGE = 1000;
const PARALLEL = 4;
const empty = (): PermitCount => ({ homes: 0, eligibleHomes: 0, matchedHomes: 0, datedHvacPermits: 0 });

async function batches<T, Result>(items: T[], collect: (item: T) => Promise<Result>) {
  const results: Result[] = [];
  for (let i = 0; i < items.length; i += PARALLEL) {
    results.push(...await Promise.all(items.slice(i, i + PARALLEL).map(collect)));
  }
  return results;
}

async function main(output: string, feed: 'cook' | MunicipalHvacFeed) {
  const env = process.env;
  const bucket = createSnapshotS3(env.SNAPSHOT_BUCKET);
  const root = `${snapshotEnvironment(env.SNAPSHOT_ENVIRONMENT ?? '')}/permits/${feed}`;
  const municipal = feed === 'cook' ? null : MUNICIPAL_HVAC_FEEDS[feed];
  const county = municipal ? 'dupage' : 'cook';
  const origin = new URL(env.SUPABASE_URL ?? '');
  const key = env.SUPABASE_SECRET_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key || origin.protocol !== 'https:' || origin.href !== origin.origin + '/') {
    throw new Error('Set SUPABASE_URL to the HTTPS origin and provide its server key.');
  }
  const headers: Record<string, string> = { apikey: key, Accept: 'application/json' };
  if (!key.startsWith('sb_secret_')) headers.Authorization = `Bearer ${key}`;

  async function rows<T>(table: string, query: Record<string, string>): Promise<T[]> {
    const response = await fetch(new URL(`/rest/v1/${table}?${new URLSearchParams(query)}`, origin), {
      headers, redirect: 'error', signal: AbortSignal.timeout(18_000)
    });
    if (!response.ok) throw new Error(`Could not read ${table} (HTTP ${response.status}).`);
    return await response.json() as T[];
  }

  async function currentStatus() {
    const [status] = await rows<Status>('hub_sync_status', { select: 'snapshot_rows,last_refreshed_at', limit: '1' });
    if (!status?.last_refreshed_at || !Number.isFinite(Date.parse(status.last_refreshed_at))) {
      throw new Error('The property snapshot has no refresh timestamp.');
    }
    return status;
  }

  async function object<T>(path: string) {
    const result = await bucket.get(`${root}/${path}`);
    if (!result) throw new Error(`Missing published permit object ${path}.`);
    return { data: JSON.parse(result.raw) as T, etag: result.etag };
  }

  const [status, current, zips] = await Promise.all([
    currentStatus(),
    object<Manifest>('current.json'),
    rows<ZipCoverage>('hub_coverage', { select: 'id,homes_indexed', kind: 'eq.zip', county: `eq.${county}`, order: 'id.asc', limit: '1000' })
  ]);
  const { release, dataAsOf, prefixes, issuedSince, issuedThrough } = current.data;
  if (current.data.version !== 1 || !/^\d{8}T\d{12}Z$/.test(release) ||
      typeof dataAsOf !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(dataAsOf) ||
      !Number.isFinite(Date.parse(dataAsOf)) || !Array.isArray(prefixes) ||
      !prefixes.every((prefix) => /^\d{3}$/.test(prefix)) || !zips.length ||
      (municipal && (!isCalendarDate(issuedSince) || (issuedThrough != null &&
        (!isCalendarDate(issuedThrough) || issuedThrough < issuedSince))))) throw new Error('Invalid coverage or permit manifest.');

  const feedZips = municipal ? zips.filter(({ id }) => municipal.zips.some((zip) => id === `zip-${zip}`)) : zips;
  if (!feedZips.length) throw new Error('No active ZIPs match the permit feed.');
  const coverage = await batches(feedZips, async ({ id, homes_indexed }) => {
    const zip = id.replace(/^zip-/, '');
    const expected = Number(homes_indexed);
    if (!/^\d{5}$/.test(zip) || !Number.isSafeInteger(expected) || expected < 0) throw new Error('Invalid ZIP coverage row.');
    const query = {
      select: 'property_key,parcel_id,territory_id', county: `ilike.${county}`, zip: `eq.${zip}`, order: 'property_key.asc', limit: String(PAGE)
    };
    const parcels = await rows<Parcel>('hub_service_property_snapshot', query);
    while (parcels.length < expected) {
      const cursor = parcels.at(-1)?.property_key;
      if (!cursor) break;
      const page = await rows<Parcel>('hub_service_property_snapshot', { ...query, property_key: `gt.${cursor}` });
      if (!page.length || page.at(-1)?.property_key === cursor) break;
      parcels.push(...page);
    }
    if (parcels.length !== expected) throw new Error(`Property and coverage counts differ for ZIP ${zip}.`);
    return { zip, parcels };
  });

  const total = empty();
  const territories = new Map<string, PermitCount>();
  const byZip = new Map<string, PermitCount>();
  const byPin = new Map<string, PermitCount[]>();
  const propertyKeys = new Set<string>();
  for (const { zip, parcels } of coverage) {
    const zipCount = empty();
    byZip.set(zip, zipCount);
    for (const parcel of parcels) {
      if (propertyKeys.has(parcel.property_key)) throw new Error('Duplicate property keys in the property snapshot.');
      propertyKeys.add(parcel.property_key);
      const scopes = [total, zipCount];
      if (parcel.territory_id) {
        const existing = territories.get(parcel.territory_id) ?? empty();
        territories.set(parcel.territory_id, existing);
        scopes.push(existing);
      }
      for (const scope of scopes) scope.homes++;
      const pin = (municipal ? normalizeDuPagePin : normalizeCookPin)(parcel.parcel_id ?? '');
      if (!pin) continue;
      if (byPin.has(pin)) throw new Error('Duplicate normalized parcel numbers in the property snapshot.');
      byPin.set(pin, scopes);
      if (!municipal) for (const scope of scopes) scope.eligibleHomes++;
    }
  }
  const indexedPrefixes = new Set(Array.from(byPin.keys(), (pin) => pin.slice(0, 3)));
  const relevant = Array.from(new Set(prefixes.filter((prefix) => indexedPrefixes.has(prefix))));
  let latestIssue = '';
  await batches(relevant, async (prefix) => {
    type Shard = Record<string, (Parameters<typeof publishedPermitKind>[0] & { id: string; issuedOn: string })[]>;
    const shard = await object<Shard>(`releases/${release}/${prefix}.json`);
    for (const [pin, permits] of Object.entries(shard.data)) {
      const scopes = byPin.get(pin);
      if (!scopes) continue;
      if (municipal) {
        for (const scope of scopes) scope.eligibleHomes++;
        const seen = new Set<string>();
        for (const permit of permits) {
          if (!permit.id || seen.has(permit.id) || !isCalendarDate(permit.issuedOn) ||
              permit.issuedOn < issuedSince! || permit.issuedOn > (issuedThrough ?? dataAsOf.slice(0, 10))) {
            throw new Error('Duplicate or invalid dated municipal permit record.');
          }
          seen.add(permit.id);
          if (permit.issuedOn > latestIssue) latestIssue = permit.issuedOn;
        }
      }
      const hvac = permits.filter((permit) => publishedPermitKind(permit) === 'hvac').length;
      if (!hvac) continue;
      for (const scope of scopes) {
        scope.matchedHomes++;
        scope.datedHvacPermits += hvac;
      }
    }
  });
  const [after, confirmation] = await Promise.all([currentStatus(), object<Manifest>('current.json')]);
  if (after.last_refreshed_at !== status.last_refreshed_at || after.snapshot_rows !== status.snapshot_rows ||
      confirmation.etag !== current.etag) throw new Error('The property or permit snapshot changed during the join. Run it again.');
  if (municipal && !latestIssue) throw new Error('No dated municipal permits matched the active property snapshot.');
  const report = {
    version: 1, permitRelease: release, permitDataAsOf: dataAsOf, propertySnapshotAt: status.last_refreshed_at,
    ...(municipal ? { issuedSince, issuedThrough: issuedThrough ?? latestIssue } : {}),
    builtAt: new Date().toISOString(), total, byTerritory: Object.fromEntries(territories), byZip: Object.fromEntries(byZip)
  };
  await writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ ...total, permitRelease: release, propertySnapshotAt: status.last_refreshed_at }));
}

const [output, feed = 'cook', extra] = process.argv.slice(2);
if (!output || extra || (feed !== 'cook' && feed !== 'naperville' && feed !== 'lombard')) {
  console.error('Usage: node --experimental-strip-types scripts/build-cook-hvac-coverage.ts <new-summary.json> [cook|naperville|lombard]');
  process.exitCode = 2;
} else {
  await main(output, feed).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'HVAC coverage build failed.');
    process.exitCode = 1;
  });
}
