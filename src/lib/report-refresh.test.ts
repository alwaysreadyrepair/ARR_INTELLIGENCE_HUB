import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishRefresh } from '../../scripts/refresh-report.ts';

for (const [label, collectorStatus, change, expected] of [
  ['successful refresh', 0, true, 0],
  ['partial refresh', 2, true, 2],
  ['unchanged failed refresh', 1, false, 1]
] as const) {
  test(label, () => {
    const calls: string[][] = [];
    let snapshot = Buffer.from('previous');
    const result = publishRefresh('seo', 'staging', '0', (script, ...args) => {
      calls.push([script, ...args]);
      if (script !== 'seo-refresh.ts') return 0;
      if (change) snapshot = Buffer.from('next');
      return collectorStatus;
    }, () => snapshot);
    assert.equal(result, expected);
    assert.deepEqual(calls, [
      ['snapshot.ts', 'pull', 'seo', 'staging'],
      ['seo-refresh.ts', '--max-usd=0'],
      ...(change ? [['snapshot.ts', 'push', 'seo', 'staging']] : [])
    ]);
  });
}
test('refresh job stops before spending when the live snapshot cannot be pulled', () => {
  assert.equal(publishRefresh('traffic', 'production', '0', (script, ...args) => {
    assert.equal(script, 'snapshot.ts');
    assert.deepEqual(args, ['pull', 'traffic', 'production']);
    return 3;
  }, () => assert.fail('The prior snapshot was not pulled.')), 3);
});

test('GA4 first collection prepares a conditional first write', () => {
  let data = Buffer.alloc(0);
  const calls: string[][] = [];
  assert.equal(publishRefresh('analytics', 'staging', '0', (script, ...args) => {
    calls.push([script, ...args]);
    if (script === 'analytics-refresh.ts') data = Buffer.from('aggregate GA4 data');
    return 0;
  }, () => data, true), 0);
  assert.deepEqual(calls, [
    ['snapshot.ts', 'pull', 'analytics', 'staging', '--first-run'],
    ['analytics-refresh.ts'],
    ['snapshot.ts', 'push', 'analytics', 'staging', '--first-run']
  ]);
});

test('a failed AEO collector never uploads a changed snapshot', () => {
  const calls: string[][] = [];
  let snapshot = Buffer.alloc(0);
  assert.equal(publishRefresh('aeo', 'production', '0', (script, ...args) => {
    calls.push([script, ...args]);
    if (script !== 'aeo-refresh.ts') return 0;
    snapshot = Buffer.from('unexpected snapshot after failure');
    return 1;
  }, () => snapshot, true, ['--answers']), 1);
  assert.deepEqual(calls, [
    ['snapshot.ts', 'pull', 'aeo', 'production', '--first-run'],
    ['aeo-refresh.ts', '--answers']
  ]);
});
