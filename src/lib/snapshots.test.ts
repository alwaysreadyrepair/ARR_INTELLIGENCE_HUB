import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { S3Client } from '@aws-sdk/client-s3';
import { createSnapshotS3 } from './snapshots.ts';

type FixtureRequest = { method: string; path: string; headers: Record<string, string>; query?: object };

function s3Fixture(versioning = 'Enabled') {
  const requests: FixtureRequest[] = [];
  const client = new S3Client({
    region: 'us-east-1',
    endpoint: 'https://s3.example.test',
    forcePathStyle: true,
    credentials: { accessKeyId: 'fixture', secretAccessKey: 'fixture' },
    maxAttempts: 1,
    requestHandler: {
      async handle(request: FixtureRequest) {
        requests.push(request);
        const xml = (statusCode: number, raw: string) =>
          ({ response: { statusCode, headers: { 'content-type': 'application/xml' }, body: Readable.from([Buffer.from(raw)]) } });
        if (request.query && Object.hasOwn(request.query, 'versioning')) {
          return xml(200, `<VersioningConfiguration><Status>${versioning}</Status></VersioningConfiguration>`);
        }
        if (request.method === 'GET') {
          if (request.path.includes('/seo/')) return xml(404, '<Error><Code>NoSuchKey</Code></Error>');
          return xml(403, '<Error><Code>AccessDenied</Code></Error>');
        }
        if (request.headers['if-match']) return xml(412, '<Error><Code>PreconditionFailed</Code></Error>');
        return { response: { statusCode: 200, headers: { etag: '"next"', 'x-amz-version-id': 'v2' } } };
      }
    }
  });
  return { client, requests };
}

test('S3 snapshot reads distinguish an absent key from denied access', async () => {
  const { client, requests } = s3Fixture();
  const storage = createSnapshotS3('arr-snapshots', client);
  assert.equal(await storage.get('staging/seo/snapshot.json'), null);
  await assert.rejects(storage.get('staging/traffic/snapshot.json'), /AccessDenied/);
  assert.deepEqual(requests.map((r) => r.path), [
    '/arr-snapshots/staging/seo/snapshot.json', '/arr-snapshots/staging/traffic/snapshot.json'
  ]);
});

test('S3 snapshot writes require versioning and use conditional creation or replacement', async () => {
  const disabled = s3Fixture('Suspended');
  const wrongBucket = createSnapshotS3('arr-snapshots', disabled.client);
  await assert.rejects(wrongBucket.put('staging/seo/snapshot.json', '{}', null), /versioning must be enabled/i);
  assert.ok(disabled.requests.every((r) => r.method !== 'PUT'));

  const { client, requests } = s3Fixture();
  const storage = createSnapshotS3('arr-snapshots', client);
  assert.deepEqual(await storage.put('staging/seo/snapshot.json', '{}', null), { etag: '"next"', versionId: 'v2' });
  await assert.rejects(storage.put('staging/seo/snapshot.json', '{}', '"prior"'), /changed since.*pull/i);
  assert.deepEqual(requests.filter((r) => r.method === 'PUT').map((r) => [
    r.headers['if-none-match'], r.headers['if-match']
  ]), [['*', undefined], [undefined, '"prior"']]);
});
