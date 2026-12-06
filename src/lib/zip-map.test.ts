import assert from 'node:assert/strict';
import test from 'node:test';
import { buildZipMap, placeZipLabels, zipFromCoverage } from './zip-map.ts';

test('coverage records resolve a five-digit ZIP from the ID or the legacy display name', () => {
  assert.equal(zipFromCoverage({ id: 'zip-60462', name: 'Orland Park' }), '60462');
  assert.equal(zipFromCoverage({ id: 'other', name: '60525 · La Grange' }), '60525');
  assert.equal(zipFromCoverage({ id: 'other', name: '605251' }), undefined);
});

test('labels keep a selected ZIP when nearby ZIP labels would overlap', () => {
  const [area] = buildZipMap(['60462']).filter(({ zip }) => zip === '60462');
  const nearby = { ...area!, zip: '60467' };
  assert.deepEqual(placeZipLabels([area!, nearby], 100, '60467').map(({ zip }) => zip), ['60467']);
});

test('the map uses distinct Census polygons and keeps nearby ZIPs as context', () => {
  const map = buildZipMap(['60462', '60467', '99999']);
  const east = map.find((shape) => shape.zip === '60462')!;
  const west = map.find((shape) => shape.zip === '60467')!;
  assert.ok(east.path.startsWith('M') && east.path.endsWith('Z'));
  assert.notEqual(east.path, west.path);
  assert.ok(east.center[0] > west.center[0]);
  assert.ok(map.some((shape) => shape.zip !== east.zip && shape.zip !== west.zip));
  assert.ok(!map.some((shape) => shape.zip === '99999'));
  assert.deepEqual(buildZipMap(['99999']), []);
});
