/* In-memory repositories over the mock dataset. This is the ONLY place mock data is imported.
 * Aggregations here are simple reduces. The Supabase versions push the same work into SQL views/RPCs. */

import { mockCompetitorWatch } from '../../data/mock/competitor-watch.ts';
import type { HeatingType, Property, PropertyDetail } from '../../domain/types.ts';
import { buildMockDataset, type MockDataset } from '../../data/mock/dataset.ts';
import { newest } from '../../lib/freshness.ts';
import { decadeOf, median, SQFT_BANDS, sqftBand } from '../../lib/stats.ts';
import type { HousingProfile, Page, PropertyQuery, Repositories, TerritoryFilter } from '../types.ts';
import { mockSeoRepository } from './seo.ts';
import { mockTrafficRepository } from './traffic.ts';
import { mockListingsRepository } from './listings.ts';
import { mockBillingRepository } from './billing.ts';
import { buildMockClients } from '../../data/mock/clients.ts';
import { analyticsOf, matchesClient, overviewOf, sortClients, worklistOf } from '../../lib/crm/clients.ts';
import { membershipInputOf } from '../../lib/crm/members.ts';
import { createLayerStore } from '../../lib/crm/layer.ts';
import { rng } from '../../lib/rng.ts';
import type { ClientsByZip } from '../../domain/clients.ts';

const HEATING_ORDER: HeatingType[] = ['forced-air-gas', 'boiler', 'heat-pump', 'electric', 'other', 'unknown'];

/** Strip the detail-only arrays so list results match the `Property` shape a real list query returns. */
const summary = ({ permits: _p, sales: _s, overrides: _o, versions: _v, ...p }: PropertyDetail): Property => p;

export function matches(p: Property, q: PropertyQuery): boolean {
  if (q.q) {
    const needle = q.q.toLowerCase().replace(/[^a-z0-9]/g, '');
    const hay = `${p.address}${p.city}${p.zip}${p.pin}`.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!hay.includes(needle)) return false;
  }
  if (q.zip && p.zip !== q.zip) return false;
  if (q.city && p.city !== q.city) return false;
  if (q.township && p.township !== q.township) return false;
  if (q.county && p.county !== q.county) return false;
  if (q.yearBuiltMin != null && (p.yearBuilt == null || p.yearBuilt < q.yearBuiltMin)) return false;
  if (q.yearBuiltMax != null && (p.yearBuilt == null || p.yearBuilt > q.yearBuiltMax)) return false;
  if (q.sqftMin != null && (p.sqft == null || p.sqft < q.sqftMin)) return false;
  if (q.sqftMax != null && (p.sqft == null || p.sqft > q.sqftMax)) return false;
  if (q.stories && p.stories !== q.stories) return false;
  if (q.heatingType && p.heatingType !== q.heatingType) return false;
  if (q.centralAir && p.centralAir !== q.centralAir) return false;
  if (q.basement && p.basement !== q.basement) return false;
  if (q.noHvacPermitSince && p.lastHvacPermitOn && p.lastHvacPermitOn >= q.noHvacPermitSince) return false;
  if (q.source && p.primarySource.source !== q.source) return false;
  return true;
}

function profileOf(homes: Property[], territory: string, label: string): HousingProfile {
  const years = homes.map((h) => h.yearBuilt).filter((y): y is number => y != null);
  const decades = new Map<number, number>();
  for (const y of years) decades.set(decadeOf(y), (decades.get(decadeOf(y)) ?? 0) + 1);
  const bands = new Map<string, number>();
  for (const h of homes) if (h.sqft != null) bands.set(sqftBand(h.sqft), (bands.get(sqftBand(h.sqft)) ?? 0) + 1);
  const heat = new Map<HeatingType, number>();
  for (const h of homes) heat.set(h.heatingType, (heat.get(h.heatingType) ?? 0) + 1);
  return {
    territory, label, homes: homes.length,
    medianYearBuilt: median(years),
    medianSqft: median(homes.map((h) => h.sqft).filter((s): s is number => s != null)),
    byDecade: [...decades].sort(([a], [b]) => a - b).map(([decade, n]) => ({ decade, homes: n })),
    yearBuiltUnknown: homes.length - years.length,
    bySqftBand: SQFT_BANDS.map((b) => ({ band: b.band, homes: bands.get(b.band) ?? 0 })),
    byHeatingType: HEATING_ORDER.map((type) => ({ type, homes: heat.get(type) ?? 0 })).filter((x) => x.homes > 0),
    centralAir: {
      yes: homes.filter((h) => h.centralAir === 'yes').length,
      no: homes.filter((h) => h.centralAir === 'no').length,
      unknown: homes.filter((h) => h.centralAir === 'unknown').length
    },
    withHvacPermit: homes.filter((h) => h.lastHvacPermitOn).length,
    asOf: newest(homes.map((h) => h.lastRefreshedAt)) ?? ''
  };
}

export function createMockRepositories(data: MockDataset): Repositories {
  const all = data.properties;
  const townshipName = (id: string) => data.coverage.find((a) => a.id === id)?.name.replace(/ Township$/, '');
  const inTerritory = (f: TerritoryFilter) => (p: Property) =>
    (!f.territory || p.township === townshipName(f.territory)) && (!f.source || p.primarySource.source === f.source);

  return {
    kind: 'mock',
    seo: mockSeoRepository(data.now),
    traffic: mockTrafficRepository(data.now),
    analytics: async () => null,
    rybbit: async () => null,
    aeoTracker: async () => null,
    listings: mockListingsRepository(data.now),
    competitorWatch: async () => mockCompetitorWatch(data.now),
    billing: mockBillingRepository(data.now),
    properties: {
      async search(q) {
        const pageSize = Math.min(100, Math.max(1, q.pageSize ?? 25));
        const page = Math.max(1, q.page ?? 1);
        const hits = all.filter((p) => matches(p, q)).map(summary);
        const dir = q.dir === 'desc' ? -1 : 1;
        const key = q.sort ?? 'address';
        hits.sort((a, b) => {
          const av = a[key], bv = b[key];
          if (av == null) return 1;
          if (bv == null) return -1;
          const c = typeof av === 'string' && typeof bv === 'string' ? av.localeCompare(bv, 'en', { numeric: true }) : av < bv ? -1 : av > bv ? 1 : 0;
          return c * dir;
        });
        return { items: hits.slice((page - 1) * pageSize, page * pageSize), total: hits.length, page, pageSize } satisfies Page<Property>;
      },
      async get(id) {
        return all.find((p) => p.id === id) ?? null;
      },
      async facets() {
        const uniq = (xs: string[]) => [...new Set(xs)].sort();
        return { zips: uniq(all.map((p) => p.zip)), cities: uniq(all.map((p) => p.city)), townships: uniq(all.map((p) => p.township)) };
      }
    },
    markets: {
      async profile(f) {
        const label = f.territory ? (data.coverage.find((a) => a.id === f.territory)?.name ?? f.territory) : 'All territories';
        return profileOf(all.filter(inTerritory(f)), f.territory ?? 'all', label);
      },
      async compareTerritories(f) {
        return data.coverage
          .filter((a) => a.kind === 'township' && a.homesIndexed > 0)
          .map((a) => profileOf(all.filter(inTerritory({ territory: a.id, source: f.source })), a.id, a.name))
          .filter((p) => p.homes > 0)
          .sort((a, b) => b.homes - a.homes);
      },
      async countByAgeAndPermit(f) {
        const pool = all.filter(inTerritory(f));
        const matching = pool.filter((p) => p.yearBuilt != null && p.yearBuilt < f.builtBefore && (!p.lastHvacPermitOn || p.lastHvacPermitOn < f.noPermitSince)).length;
        return { matching, of: pool.length };
      },
      async snapshotCount() {
        return 1;
      }
    },
    coverage: {
      async list(f = {}) {
        return data.coverage.filter((a) => (!f.kind || a.kind === f.kind) && (!f.county || a.county === f.county));
      },
      async get(id) {
        return data.coverage.find((a) => a.id === id) ?? null;
      }
    },
    weather: {
      async areas() {
        return data.weatherAreas;
      },
      async observations(areaId, from, to) {
        return data.observations.filter((o) => o.areaId === areaId && o.date >= from && o.date <= to);
      },
      async normals(areaId) {
        return data.normals.filter((n) => n.areaId === areaId);
      },
      async forecast(areaId) {
        return data.forecasts.find((f) => f.areaId === areaId) ?? null;
      },
      async alerts(areaId) {
        return data.alerts.filter((a) => !areaId || a.areaId === areaId);
      }
    },
    demand: {
      async daily(from, to, areaId) {
        return data.demand.filter((d) => d.date >= from && d.date <= to && (!areaId || d.areaId === areaId));
      }
    },
    ingestion: {
      async list(f = {}) {
        return data.jobs.filter((j) => !f.status || j.status === f.status);
      },
      async get(id) {
        return data.jobs.find((j) => j.id === id) ?? null;
      }
    },
    quality: {
      async list(f = {}) {
        return data.issues.filter((i) => (!f.kind || i.kind === f.kind) && (!f.severity || i.severity === f.severity) && (!f.status || i.status === f.status));
      }
    },
    projects: {
      async list() {
        return data.projects;
      }
    },
    audit: {
      async recent(limit) {
        return [...data.audit].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
      }
    },
    clients: (() => {
      let built: ReturnType<typeof buildMockClients> | null = null;
      const clients = () => (built ??= buildMockClients(data.now));
      return {
        async overview() { return overviewOf(clients(), data.now); },
        async search(q) {
          const pageSize = Math.min(200, Math.max(1, q.pageSize ?? 50));
          const page = Math.max(1, q.page ?? 1);
          const tagged = q.tag ? layer.tagged(q.tag) : null;
          const hits = clients().filter((c) => (!tagged || tagged.has(c.summary.id))
            && matchesClient(c.summary, q, data.now, c.quotes.filter((x) => x.status === 'proposed').length));
          const items = sortClients(hits.map((c) => c.summary), q).slice((page - 1) * pageSize, page * pageSize);
          return { items, total: hits.length, page, pageSize };
        },
        async get(id) { return clients().find((c) => c.summary.id === id) ?? null; },
        async analytics() { return analyticsOf(clients()); },
        async worklist(kind) { return worklistOf(clients(), kind, data.now); },
        async memberships() { return membershipInputOf(clients()); },
        async layer(id) { return layer.layer(id); },
        async addNote(id, body, author) { return layer.addNote(id, body, author, new Date()); },
        async setTag(id, tag, on, author) { layer.setTag(id, tag, on, author, new Date()); },
        async tagCounts() { return layer.tagCounts(); },
        async segments() { return layer.segments(); },
        async saveSegment(name, criteria, author) { return layer.saveSegment(name, criteria, author, new Date()); },
        async deleteSegment(id) { return layer.deleteSegment(id); },
        async byZip() {
          // Stand-in for the Sera contact export: each mock client gets a ZIP from the mock coverage, and most match a
          // mock home there by address.
          const r = rng(60643);
          const zips = data.coverage.filter((a) => a.kind === 'zip' && a.homesIndexed > 0);
          const rows = new Map<string, ClientsByZip['zips'][number]>();
          const decades = new Map<number, number>();
          let matched = 0;
          for (const c of clients()) {
            if (c.summary.mergedInto) continue;
            const area = r.weighted(zips.map((z) => [z, z.homesIndexed] as const));
            const zip = area.id.replace(/^zip-/, '');
            const row = rows.get(zip) ?? { zip, label: area.name, clients: 0, members: 0, matchedHomes: 0, homes: area.homesIndexed };
            row.clients++;
            if (c.summary.membership === 'active') row.members++;
            const homes = all.filter((p) => p.zip === zip);
            if (homes.length && r.next() < 0.82) {
              const home = r.pick(homes);
              row.matchedHomes++; matched++;
              if (home.yearBuilt) decades.set(Math.floor(home.yearBuilt / 10) * 10, (decades.get(Math.floor(home.yearBuilt / 10) * 10) ?? 0) + 1);
            }
            rows.set(zip, row);
          }
          const zipRows = [...rows.values()].sort((a, b) => b.clients - a.clients || a.zip.localeCompare(b.zip));
          return {
            exportAsOf: data.now.toISOString(), locations: zipRows.reduce((n, z) => n + z.clients, 0), matched, zips: zipRows,
            decades: [...decades].sort(([a], [b]) => a - b).map(([decade, n]) => ({ decade, clients: n }))
          };
        }
      };
    })()
  };
}

/* Notes, tags and segments made in mock mode live for the life of the process, across the daily dataset rebuild. */
const layer = createLayerStore();

/* Build the dataset once per calendar day, not per request. */
let cached: { day: string; repos: Repositories } | null = null;
export function mockRepositories(now = new Date()): Repositories {
  const day = now.toISOString().slice(0, 10);
  if (!cached || cached.day !== day) cached = { day, repos: createMockRepositories(buildMockDataset(now)) };
  return cached.repos;
}
