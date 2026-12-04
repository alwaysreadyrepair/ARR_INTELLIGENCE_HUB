import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotStore } from './snapshots.ts';

test('no bucket: no store in a build, local files in dev (missing file is null)', async () => {
  assert.equal(snapshotStore(undefined, false), undefined);
  assert.equal(await snapshotStore(undefined, true)!.get('nope-not-a-kind:snapshot', 'json'), null);
});
