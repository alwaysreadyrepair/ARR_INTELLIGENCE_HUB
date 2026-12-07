import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GET } from '../../pages/seo/export/[report].csv.ts';
import { buildMockSeoSnapshot } from '../../data/mock/seo.ts';
import { seoRepositoryFrom } from '../../repositories/seo.ts';

test('Search Console exports real query and page metrics without a rankings snapshot', async () => {
  const now = new Date('2026-12-05T22:00:00Z');
  const snapshot = { ...buildMockSeoSnapshot(now), rankings: [] };
  const gsc = snapshot.searchConsole!;
  const seo = seoRepositoryFrom('snapshot', async () => snapshot);
  for (const kind of ['queries', 'pages'] as const) {
    const report = `search-console-${kind}`;
    const context = {
      params: { report }, url: new URL(`https://hub.test/seo/export/${report}.csv`), locals: { repos: { seo }, now, simulate: null }
    } as unknown as Parameters<typeof GET>[0];
    const response = await GET(context);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Content-Type'), 'text/csv; charset=utf-8');
    assert.equal(response.headers.get('Content-Disposition'), `attachment; filename="arr-${report}-${gsc.period.end}.csv"`);
    const lines = (await response.text()).trim().split(/\r?\n/);
    assert.equal(lines.length, gsc[kind].length + 1);
    assert.match(lines[0]!, /Impressions.*Average position/);
    assert.match(lines[1]!, new RegExp(gsc.period.start));
  }
});
