import { COUNTY_LABEL } from '../lib/format.ts';
import type { Basement, CentralAir, County, CoverageArea, HeatingType, Property, SourceId, Stories } from '../domain/types.ts';
import type { HousingProfile, Page, Repositories } from './types.ts';
import { DuplicateSegment, isClientId, normalizeTag, segmentCriteria, type ClientAnalytics, type ClientDetail, type ClientLayer, type ClientNote, type ClientOverview, type ClientSegment, type ClientsByZip, type ClientSummary, type MembershipInput, type WorkItem } from '../domain/clients.ts';

/** PostgREST returns numeric columns as JSON numbers, but be strict: a summed numeric can arrive as a string. */
const MONEY_KEYS = new Set(['openQuoteValue', 'paidTotal']);
function numbers<T extends object>(row: T): T {
  const out = { ...row } as Record<string, unknown>;
  for (const k of MONEY_KEYS) if (typeof out[k] === 'string') out[k] = Number(out[k]);
  return out as T;
}
import { visualCrossingWeather } from './weather.ts';
import { noaaWeather } from './noaa-weather.ts';
import { createCookPermitReader, normalizeCookPin } from '../lib/cook-permits.ts';
import { createNapervillePermitReader, normalizeDuPagePin } from '../lib/naperville-permits.ts';
import { createLombardPermitReader } from '../lib/lombard-permits.ts';
import type { ReadPermits } from '../lib/permit-snapshot.ts';
import { ACCELA_VERIFIED_AT, accelaPermit, accelaPilot } from '../lib/dupage-accela-permits.ts';

import { readWillCountyHvac } from '../lib/will-county-hvac.ts';

type LiveRepositories = Omit<Repositories, 'seo' | 'traffic' | 'analytics' | 'rybbit' | 'aeoTracker' | 'listings' | 'competitorWatch' | 'billing'>;
type Count = 'exact' | 'planned';
type AssessorSource = 'cook-assessor' | 'dupage-assessor' | 'will-assessor';

interface PropertyRow {
  property_key: string;
  parcel_id: string;
  county: string;
  township: string | null;
  municipality: string | null;
  zip: string | null;
  source_year: number | null;
  collected_at: string;
  updated_at: string | null;
}

interface PropertyFactsRow {
  year_built?: number | null;
  sqft?: number | null;
  stories?: number | string | null;
  heating_raw?: string | null;
  central_air?: boolean | string | null;
  basement?: string | null;
}

interface SnapshotRow extends PropertyRow, PropertyFactsRow {
  address_line: string | null;
  city: string | null;
  address_zip: string | null;
  fact_source: string | null;
  fact_updated_at: string | null;
}

interface DetailRow extends PropertyRow {
  property_addresses: { address_line: string | null; city: string | null; zip: string | null; is_primary: boolean }[];
  residential_characteristics: (PropertyFactsRow & { is_primary_card: boolean; source: string | null; collected_at: string | null })[];
}

interface CoverageRow {
  id: string;
  kind: CoverageArea['kind'];
  name: string | null;
  county: County;
  township_id: string | null;
  homes_indexed: number | string;
  parcels_expected: number | string | null;
  last_refreshed_at: string | null;
  source_year: number | null;
  source: SourceId | null;
  missing_sqft: number | string;
  missing_year_built: number | string;
  missing_stories: number | string;
  missing_heating_type: number | string;
  tile_col: number | string;
  tile_row: number | string;
}

type SyncStatusRow = { refresh_needed: boolean; snapshot_rows: string | number; last_refreshed_at: string | null };
type RefreshRunRow = { id: string; status: string; requested_by: string | null; started_at: string; finished_at: string | null; rows_after: string | number | null };

type ServiceZip = { zip: string; name: string; township: string | null };

const PROPERTY_COLUMNS = 'property_key,parcel_id,county,township,municipality,zip,source_year,collected_at,updated_at';
const FACT_COLUMNS = 'year_built,sqft,stories,heating_raw,central_air,basement';
const SNAPSHOT_SELECT = `${PROPERTY_COLUMNS},address_line,city,address_zip,${FACT_COLUMNS},fact_source,fact_updated_at`;
const DETAIL_SELECT = `${PROPERTY_COLUMNS},property_addresses!inner(address_line,city,zip,is_primary),residential_characteristics(${FACT_COLUMNS},is_primary_card,source,collected_at)`;
const SORT_COLUMNS = { address: 'address_line', yearBuilt: 'year_built', sqft: 'sqft', lastRefreshedAt: 'fact_updated_at' } as const;

function assessorCounty(source: SourceId | undefined): County | undefined {
  if (source === 'cook-assessor') return 'cook';
  if (source === 'dupage-assessor') return 'dupage';
  if (source === 'will-assessor') return 'will';
}

function countyOf(value: string): County {
  const county = value.toLowerCase();
  if (county.includes('dupage')) return 'dupage';
  if (county.includes('will')) return 'will';
  return 'cook';
}

function storiesOf(value: PropertyFactsRow['stories']): Stories | null {
  const text = String(value ?? '').toLowerCase();
  if (text.includes('split')) return 'split';
  if (text.startsWith('1.5')) return '1.5';
  if (text.startsWith('1')) return '1';
  if (text.startsWith('2')) return '2';
  if (text === '3' || text === '3+') return '3+';
  return null;
}

function heatingOf(value: PropertyFactsRow['heating_raw']): HeatingType {
  const text = (value ?? '').toLowerCase();
  if (/boiler|steam|hot water/.test(text)) return 'boiler';
  if (text.includes('heat pump')) return 'heat-pump';
  if (text.includes('electric')) return 'electric';
  if (/gas|forced/.test(text)) return 'forced-air-gas';
  return text ? 'other' : 'unknown';
}

function airOf(value: PropertyFactsRow['central_air']): CentralAir {
  if (/^(yes|y|true|central air|central)$/i.test(String(value))) return 'yes';
  if (/^(no|n|false)$/i.test(String(value))) return 'no';
  return 'unknown';
}

function basementOf(value: PropertyFactsRow['basement']): Basement {
  const text = (value ?? '').toLowerCase();
  if (text.includes('full')) return 'full';
  if (text.includes('partial')) return 'partial';
  if (text.includes('crawl')) return 'crawl';
  if (/slab|none/.test(text)) return 'slab';
  return 'unknown';
}

function toProperty(row: PropertyRow, address: { line?: string | null; city?: string | null; zip?: string | null }, facts: PropertyFactsRow, sourceName: string | null, retrievedAt: string, refreshedAt: string): Property {
  const county = countyOf(row.county);
  const factCounty = sourceName && /cook|will|dupage/i.test(sourceName) ? countyOf(sourceName) : county;
  const source: AssessorSource = `${factCounty}-assessor`;
  const zip = address.zip ?? row.zip ?? '';
  return {
    id: row.property_key, pin: row.parcel_id, address: address.line ?? 'Address unavailable',
    city: address.city ?? row.municipality ?? '', zip, township: row.township ?? '', county,
    yearBuilt: facts.year_built ?? null, sqft: facts.sqft ?? null, stories: storiesOf(facts.stories),
    heatingType: heatingOf(facts.heating_raw), centralAir: airOf(facts.central_air), basement: basementOf(facts.basement),
    lastHvacPermitOn: null, weatherAreaId: zip,
    primarySource: {
      source, label: `${COUNTY_LABEL[factCounty]} County Assessor${row.source_year ? ` — ${row.source_year} release` : ''}`,
      retrievedAt, sourceYear: row.source_year ?? undefined
    },
    lastRefreshedAt: refreshedAt
  };
}

function toCoverage(row: CoverageRow): CoverageArea {
  const name = row.name ?? (row.kind === 'zip' ? row.id : 'Unknown township');
  return {
    id: row.id, kind: row.kind, name, county: row.county, townshipId: row.township_id,
    homesIndexed: Number(row.homes_indexed), parcelsExpected: row.parcels_expected == null ? null : Number(row.parcels_expected),
    lastRefreshedAt: row.last_refreshed_at, sourceYear: row.source_year, source: row.source,
    missing: { sqft: Number(row.missing_sqft), yearBuilt: Number(row.missing_year_built), stories: Number(row.missing_stories), heatingType: Number(row.missing_heating_type) },
    tile: { col: Number(row.tile_col), row: Number(row.tile_row) }
  };
}

export function supabaseRepositories(
  env: Record<string, string | undefined>,
  readCookPermits: ReadPermits = createCookPermitReader(env),
  readNapervillePermits: ReadPermits = createNapervillePermitReader(env),
  readLombardPermits: ReadPermits = createLombardPermitReader(env)
): LiveRepositories {
  const key = env.SUPABASE_SECRET_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!env.SUPABASE_URL || !key) throw new Error('Live property data requires SUPABASE_URL and SUPABASE_SECRET_KEY.');
  const url = new URL(env.SUPABASE_URL);
  if (url.protocol !== 'https:' || url.href !== `${url.origin}/`) throw new Error('SUPABASE_URL must be an HTTPS origin.');
  const headers: Record<string, string> = { apikey: key, Accept: 'application/json' };
  if (!key.startsWith('sb_secret_')) headers.Authorization = `Bearer ${key}`;

  async function request<T>(path: string, init: RequestInit = {}) {
    const response = await fetch(new URL(`/rest/v1/${path}`, url), {
      ...init, headers: { ...headers, ...init.headers }, redirect: 'error', signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) throw new Error(`Supabase ${path.split('?')[0]} request failed (${response.status}).`);
    const range = response.headers.get('content-range')?.split('/')[1];
    return { data: (response.status === 204 ? null : await response.json()) as T, total: range && /^\d+$/.test(range) ? Number(range) : null };
  }

  const rows = <T>(table: string, params: URLSearchParams, count?: Count) =>
    request<T[]>(`${table}?${params}`, count ? { headers: { Prefer: `count=${count}` } } : undefined);

  const rpc = async <T>(name: string, params: Record<string, string | number | boolean | object | null>) =>
    (await request<T>(`rpc/${name}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params)
    })).data;

  const profile = ({ territory, source }: Parameters<LiveRepositories['markets']['profile']>[0]) =>
    rpc<HousingProfile>('hub_housing_profile', { p_territory: territory ?? null, p_source: source ?? null });

  const serviceZips = async () => (await rows<ServiceZip>('service_area_zips', new URLSearchParams({
    select: 'zip,name,township', active: 'eq.true', order: 'priority.asc,zip.asc'
  }))).data;

  const coverage: LiveRepositories['coverage'] = {
    async list({ county, kind } = {}) {
      const params = new URLSearchParams({ select: '*', order: 'kind.asc,id.asc' });
      if (county) params.set('county', `eq.${county}`);
      if (kind) params.set('kind', `eq.${kind}`);
      return (await rows<CoverageRow>('hub_coverage', params)).data.map(toCoverage);
    },
    async get(id) {
      const row = (await rows<CoverageRow>('hub_coverage', new URLSearchParams({ select: '*', id: `eq.${id}`, limit: '1' }))).data[0];
      return row ? toCoverage(row) : null;
    }
  };

  return {
    kind: 'supabase',
    coverage,
    properties: {
      async search(query) {
        const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 25));
        const page = Math.max(1, query.page ?? 1);
        const sort = SORT_COLUMNS[query.sort ?? 'address'];
        const params = new URLSearchParams({
          select: SNAPSHOT_SELECT, order: `${sort}.${query.dir === 'desc' ? 'desc' : 'asc'},property_key.asc`,
          offset: String((page - 1) * pageSize), limit: String(pageSize)
        });
        const search = query.q?.replace(/[(),*%_"\\]/g, ' ').trim().slice(0, 160);
        if (search) params.set('or', `(parcel_id.ilike.*${search}*,address_line.ilike.*${search}*)`);
        if (query.county) params.set('county', `ilike.${query.county}`);
        for (const [name, value] of [['zip', query.zip], ['city', query.city], ['township', query.township], ['county', assessorCounty(query.source)]] as const) {
          if (value) params.append(name, `eq.${value}`);
        }
        for (const [name, op, value] of [
          ['year_built', 'gte', query.yearBuiltMin], ['year_built', 'lte', query.yearBuiltMax],
          ['sqft', 'gte', query.sqftMin], ['sqft', 'lte', query.sqftMax]
        ] as const) {
          if (value != null) params.append(name, `${op}.${value}`);
        }
        const result = await rows<SnapshotRow>('hub_service_property_snapshot', params, 'exact');
        const items = result.data.map((row) => {
          const updatedAt = row.fact_updated_at ?? row.updated_at ?? row.collected_at;
          return toProperty(row, { line: row.address_line, city: row.city, zip: row.address_zip }, row, row.fact_source, updatedAt, updatedAt);
        });
        return { items, total: result.total ?? items.length, page, pageSize };
      },
      async get(id) {
        const pilot = accelaPilot.find((record) => record.propertyId === id);
        const params = new URLSearchParams({ select: DETAIL_SELECT, property_key: `eq.${id}`, limit: '1' });
        if (pilot) {
          params.set('zip', `eq.${pilot.zip}`);
          params.set('county', 'eq.DuPage');
          params.set('parcel_id', `eq.${pilot.pin}`);
        } else {
          const zips = (await serviceZips()).map((row) => row.zip).filter((zip) => /^\d{5}$/.test(zip));
          if (!zips.length) return null;
          params.set('zip', `in.(${zips.join(',')})`);
        }
        const { data } = await rows<DetailRow>('properties', params);
        const row = data[0];
        if (!row) return null;
        const address = row.property_addresses.find((item) => item.is_primary) ?? row.property_addresses[0];
        const facts = row.residential_characteristics.find((item) => item.is_primary_card) ?? row.residential_characteristics[0];
        const retrievedAt = facts?.collected_at ?? row.collected_at;
        const property = toProperty(row, { line: address?.address_line, city: address?.city, zip: address?.zip }, facts ?? {}, facts?.source ?? null, retrievedAt, row.updated_at ?? retrievedAt);
        const detail = { ...property, permits: [], sales: [], overrides: [], versions: [] };
        if (pilot) {
          return {
            ...detail,
            permits: [accelaPermit(pilot)],
            permitHistory: { status: 'available', source: 'dupage-accela-permits', dataAsOf: ACCELA_VERIFIED_AT }
          };
        }
        const municipality = row.municipality?.trim().toLowerCase();
        const duPageSources = {
          naperville: { source: 'naperville-permits' as const, read: readNapervillePermits },
          lombard: { source: 'lombard-permits' as const, read: readLombardPermits }
        };
        const duPageLookup = municipality === 'naperville' || municipality === 'lombard' ? duPageSources[municipality] : null;
        const permitLookup = property.county === 'cook'
          ? { source: 'cook-permits' as const, pin: normalizeCookPin(property.pin), read: readCookPermits }
          : property.county === 'dupage' && duPageLookup
            ? { ...duPageLookup, pin: normalizeDuPagePin(property.pin) }
            : null;
        if (!permitLookup?.pin) return { ...detail, permitHistory: { status: 'outside-coverage' } };
        const { source } = permitLookup;
        const history = await permitLookup.read(permitLookup.pin).catch((error: unknown) => {
          console.warn(`[hub] ${source} snapshot read failed:`, error instanceof Error ? error.message : 'unknown error');
          return null;
        });
        if (!history) return { ...detail, permitHistory: { status: 'unavailable', source } };
        if (history.covered === false) return { ...detail, permitHistory: { status: 'outside-coverage' } };
        return {
          ...detail, permits: history.permits, lastHvacPermitOn: history.permits.find((permit) => permit.kind === 'hvac')?.issuedOn ?? null,
          permitHistory: {
            status: 'available', source, dataAsOf: history.dataAsOf, issuedSince: history.issuedSince,
            ...(history.issuedThrough ? { issuedThrough: history.issuedThrough } : {})
          }
        };
      },
      async facets() {
        const data = await serviceZips();
        const distinct = (items: string[]) => [...new Set(items)].sort();
        return { zips: data.map((row) => row.zip), cities: distinct(data.map((row) => row.name)), townships: distinct(data.flatMap((row) => row.township ? [row.township] : [])) };
      }
    },
    markets: {
      profile,
      async compareTerritories({ source }) {
        const territories = await coverage.list({ kind: 'township' });
        const profiles = await Promise.all(territories.map((area) => profile({ territory: area.id, source })));
        return profiles.filter((item) => item.homes > 0).sort((a, b) => b.homes - a.homes);
      },
      async countByAgeAndPermit() { throw new Error('Permit dates are unavailable in the service-area snapshot.'); },
      async countByAge({ territory, source, builtBefore }) {
        const all = new URLSearchParams({ select: 'property_key', limit: '1' });
        const county = assessorCounty(source);
        if (territory) all.set('territory_id', `eq.${territory}`);
        if (county) all.set('county', `eq.${county}`);
        const matching = new URLSearchParams(all);
        matching.set('year_built', `lt.${builtBefore}`);
        const [total, older] = await Promise.all([
          rows('hub_service_property_snapshot', all, 'planned'), rows('hub_service_property_snapshot', matching, 'planned')
        ]);
        if (total.total == null || older.total == null) throw new Error('Supabase did not return property counts.');
        return { matching: older.total, of: total.total };
      },
      async snapshotCount() { return 1; }
    },
    weather: env.VISUAL_CROSSING_API_KEY?.trim() ? visualCrossingWeather(env.VISUAL_CROSSING_API_KEY.trim()) : noaaWeather(),
    demand: { async daily() { return []; } },
    ingestion: { async list() { return []; }, async get() { return null; } },
    propertySync: {
      willCountyHvac(scope) {
        return readWillCountyHvac(env, scope, async (propertyKeys, zips) => {
          const params = new URLSearchParams({
            select: 'property_key,zip', county: 'ilike.will',
            property_key: `in.(${propertyKeys.join(',')})`, zip: `in.(${zips.join(',')})`
          });
          const { data, total } = await rows<Pick<SnapshotRow, 'property_key' | 'zip'>>(
            'hub_service_property_snapshot', params, 'exact'
          );
          if (total !== data.length) throw new Error('Incomplete Will County parcel match.');
          return data;
        });
      },
      async status() {
        const { data: [row] } = await rows<SyncStatusRow>('hub_sync_status', new URLSearchParams({ select: 'refresh_needed,snapshot_rows,last_refreshed_at', limit: '1' }));
        if (!row) throw new Error('Hub sync status is unavailable.');
        return { refreshNeeded: row.refresh_needed, snapshotRows: Number(row.snapshot_rows), lastRefreshedAt: row.last_refreshed_at };
      },
      async runs() {
        const { data } = await rows<RefreshRunRow>('hub_refresh_runs', new URLSearchParams({
          select: 'id,status,requested_by,started_at,finished_at,rows_after', order: 'started_at.desc', limit: '8'
        }));
        return data.map((row) => ({
          id: row.id, status: row.status, requestedBy: row.requested_by, startedAt: row.started_at,
          finishedAt: row.finished_at, rowsAfter: row.rows_after == null ? null : Number(row.rows_after)
        }));
      },
      async queue(requestedBy) {
        const row = await rpc<{ id: string; already_queued: boolean }>('queue_hub_property_refresh', { p_trigger: 'manual', p_requested_by: requestedBy });
        return { id: row.id, alreadyQueued: row.already_queued };
      }
    },
    quality: { async list() { return []; } },
    projects: { async list() { return []; } },
    audit: { async recent() { return []; } },
    clients: {
      overview: () => rpc<ClientOverview>('hub_clients_overview', {}).then(numbers),
      search: (q) => rpc<Page<ClientSummary>>('hub_clients_search', {
        p_q: q.q?.trim().slice(0, 80) || null, p_membership: q.membership ?? null, p_flag: q.flag ?? null,
        p_sort: q.sort ?? 'lastSeen', p_dir: q.dir ?? 'desc', p_page: q.page ?? 1, p_page_size: q.pageSize ?? 50,
        p_tag: normalizeTag(q.tag)
      }).then((page) => ({ ...page, items: page.items.map(numbers) })),
      async get(id) {
        if (!isClientId(id)) return null;
        const detail = await rpc<ClientDetail | null>('hub_client_detail', { p_id: id });
        return detail ? { ...detail, summary: numbers(detail.summary) } : null;
      },
      analytics: () => rpc<ClientAnalytics>('hub_clients_analytics', {}),
      byZip: () => rpc<ClientsByZip>('hub_clients_by_zip', {}),
      worklist: (kind) => rpc<WorkItem[]>('hub_clients_worklist', { p_kind: kind })
        .then((xs) => xs.map((x) => ({ ...x, amount: x.amount == null ? null : Number(x.amount) }))),
      memberships: () => rpc<MembershipInput>('hub_clients_memberships', {}).then((x) => ({
        ...x, memberships: x.memberships.map((m) => ({ ...m, price: m.price == null ? null : Number(m.price) }))
      })),
      layer: (id) => rpc<ClientLayer>('hub_client_layer', { p_id: id }),
      addNote: (id, body, a) => rpc<ClientNote>('hub_add_client_note', { p_id: id, p_body: body, p_author_id: a.id, p_author: a.name }),
      async setTag(id, tag, on, a) { await rpc<null>('hub_set_client_tag', { p_id: id, p_tag: tag, p_on: on, p_author_id: a.id, p_author: a.name }); },
      tagCounts: () => rpc<{ tag: string; clients: number }[]>('hub_client_tag_counts', {}),
      segments: () => rpc<ClientSegment[]>('hub_segments', {}),
      async saveSegment(name, criteria, a) {
        try {
          return await rpc<ClientSegment>('hub_save_segment', { p_name: name, p_criteria: segmentCriteria(criteria), p_author_id: a.id, p_author: a.name });
        } catch (e) {
          if (/\(409\)/.test(String(e))) throw new DuplicateSegment(name.trim());
          throw e;
        }
      },
      deleteSegment: (id, a) => rpc<boolean>('hub_delete_segment', { p_id: id, p_author_id: a.id, p_author: a.name })
    }
  };
}
