import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seoRepositoryFrom } from '../repositories/seo.ts';

const oldDate = '2024-01-01T12:00:00.000Z';
const seo = {
  version: 1, takenAt: oldDate, targets: {}, rankings: [{ date: '2024-01-01' }], local: [], grid: [], ai: [],
  keywords: [], competitors: [], audit: null, searchConsole: null, spend: []
};

function collect(kind: 'seo' | 'traffic', prior: object | null, args: string[], fakeFetch: string, env: NodeJS.ProcessEnv = {}) {
  const root = mkdtempSync(join(tmpdir(), 'arr-report-collector-'));
  try {
    const script = `${kind}-refresh.ts`;
    const source = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
    mkdirSync(join(root, 'scripts'));
    copyFileSync(source(`scripts/${script}`), join(root, 'scripts', script));
    symlinkSync(source('src'), join(root, 'src'), 'dir');
    writeFileSync(join(root, 'package.json'), '{"type":"module"}');
    writeFileSync(join(root, 'fake-fetch.mjs'), `globalThis.fetch = ${fakeFetch}`);
    const output = join(root, `.${kind}`);
    const file = join(output, 'snapshot.json');
    const before = prior === null ? null : JSON.stringify(prior);
    if (before !== null) {
      mkdirSync(output);
      writeFileSync(file, before);
    }
    const run = spawnSync(process.execPath, ['--experimental-strip-types', '--import', './fake-fetch.mjs', `scripts/${script}`, ...args], {
      cwd: root,
      encoding: 'utf8',
      timeout: 10_000,
      env: {
        GSC_SERVICE_ACCOUNT: '{"invalid":true}', CLOUDFLARE_API_TOKEN: 'synthetic_cloudflare_token_1234567890',
        CLOUDFLARE_ZONE_ID: 'fixture-zone', CLOUDFLARE_ACCOUNT_ID: 'fixture-account',
        CLOUDFLARE_WEB_ANALYTICS_SITE_TAG: 'fixture-site', TRAFFIC_ZONE: 'example.test', ...env
      }
    });
    assert.ifError(run.error);
    const after = existsSync(file) ? readFileSync(file, 'utf8') : null;
    return { before, after, changedHistory: existsSync(join(output, 'history')), status: run.status, stdout: run.stdout, stderr: run.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('a total SEO failure leaves the existing snapshot byte for byte', () => {
  const run = collect('seo', seo, ['--only=search-console'], 'async () => new Response(null, { status: 503 })');
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /1 step\(s\) failed/);
  assert.equal(run.after, run.before);
  assert.equal(run.changedHistory, false);
});

test('a partial SEO refresh keeps the previous ranking age and records the audit age', async () => {
  const run = collect('seo', seo, ['--only=audit,search-console'], `async () =>
    new Response('<html><title>Fixture</title></html>', { headers: { 'content-type': 'text/html' } })`);
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /1 step\(s\) failed/);
  const snapshot = JSON.parse(run.after!);
  const repo = seoRepositoryFrom('snapshot', async () => snapshot);
  assert.equal(await repo.takenAt('rankings'), oldDate);
  assert.equal(await repo.takenAt('audit'), snapshot.takenAt);
  assert.notEqual(snapshot.takenAt, oldDate);
  assert.equal(await repo.takenAt('search-console'), null);
  assert.deepEqual(snapshot.rankings, seo.rankings);
});

test('default SEO collection is free even when paid credentials are present', () => {
  const run = collect('seo', seo, ['--max-usd=0'], `async (url) => {
    if (new URL(url).hostname !== 'alwaysreadyrepair.com') throw new Error('Unexpected provider request');
    return new Response('<html><title>Fixture</title></html>', { headers: { 'content-type': 'text/html' } });
  }`, { DATAFORSEO_LOGIN: 'fixture', DATAFORSEO_PASSWORD: 'fixture', OPENAI_API_KEY: 'fixture', ANTHROPIC_API_KEY: 'fixture', GSC_SERVICE_ACCOUNT: '' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Search Console|search-console/);
  const snapshot = JSON.parse(run.after!);
  assert.ok(snapshot.audit.pagesCrawled > 0);
  assert.deepEqual(snapshot.rankings, seo.rankings);
  assert.deepEqual(snapshot.spend, []);
});


test('the free refresh preserves a production-shaped SerpApi series, Search Console and performance', () => {
  const fixture = {
    ...seo,
    targets: { trackingProvider: 'serpapi', competitors: [] },
    local: [{ date: '2024-01-01' }],
    ai: [{ date: '2024-01-01', via: 'serpapi', answered: true }],
    searchConsole: { fetchedAt: oldDate },
    performance: { origin: 'https://alwaysreadyrepair.com', lighthouseFetchedAt: oldDate },
    collectedAt: { rankings: oldDate, local: oldDate, ai: oldDate, 'search-console': oldDate }
  };
  const run = collect('seo', fixture, ['--max-usd=0'], `async () =>
    new Response('<html><title>Fixture</title></html>', { headers: { 'content-type': 'text/html' } })`,
    { GSC_SERVICE_ACCOUNT: '' });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.after!);
  for (const name of ['targets', 'rankings', 'local', 'ai', 'searchConsole', 'performance'] as const) {
    assert.deepEqual(result[name], fixture[name]);
  }
  for (const [name, stamp] of Object.entries(fixture.collectedAt)) {
    assert.equal(result.collectedAt[name], stamp);
  }
  assert.equal(result.collectedAt.audit, result.takenAt);
});

test('the legacy DataForSEO tracking command refuses to change SerpApi observations', () => {
  const fixture = { ...seo, targets: { trackingProvider: 'serpapi' } };
  const run = collect('seo', fixture, ['--only=rankings,local,grid,ai', '--max-usd=5'], `async () => {
    throw new Error('Unexpected provider call');
  }`, { DATAFORSEO_LOGIN: 'test', DATAFORSEO_PASSWORD: 'test' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /Use scripts\/seo-serpapi-refresh.ts/);
  assert.equal(run.after, run.before);
});
