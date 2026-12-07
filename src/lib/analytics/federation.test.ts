import assert from 'node:assert/strict';
import test from 'node:test';
import { GA4_SCOPE } from './ga4.ts';
import { getGa4FederationOptions } from './federation.ts';

const serviceAccount = 'reporter@sample-project.iam.gserviceaccount.com';
const audience = '//iam.googleapis.com/projects/123456789012/locations/global/workloadIdentityPools/arr-hub-staging-ga4/providers/aws-staging-ecs';
const staging = {
  SNAPSHOT_ENVIRONMENT: 'staging',
  AWS_REGION: 'us-east-1',
  AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: '/v2/credentials/12345678-1234-1234-1234-123456789abc',
  GA4_FEDERATION_AUDIENCE: audience,
  GA4_FEDERATION_SERVICE_ACCOUNT: serviceAccount,
};

test('uses the staging ECS identity and requests read-only Analytics access', async () => {
  const options = getGa4FederationOptions(staging);
  assert.ok(options);
  assert.deepEqual(options.scopes, [GA4_SCOPE]);
  assert.equal(options.audience, audience);
  assert.equal(options.token_url, 'https://sts.googleapis.com/v1/token');
  assert.equal(options.service_account_impersonation_url,
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${serviceAccount}:generateAccessToken`);
  assert.equal(await options.aws_security_credentials_supplier.getAwsRegion(), 'us-east-1');
});

test('reads unexpired credentials only from the ECS task endpoint', async () => {
  const options = getGa4FederationOptions(staging, async (url, init) => {
    assert.equal(url, `http://169.254.170.2${staging.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI}`);
    assert.equal(init?.redirect, 'error');
    return Response.json({
      AccessKeyId: 'fixture-access-id', SecretAccessKey: 'fixture-secret', Token: 'fixture-token',
      Expiration: new Date(Date.now() + 60_000).toISOString(),
    });
  });
  assert.deepEqual(await options?.aws_security_credentials_supplier.getAwsSecurityCredentials(), {
    accessKeyId: 'fixture-access-id', secretAccessKey: 'fixture-secret', token: 'fixture-token',
  });
});

test('keeps existing service-account configurations available when federation is absent', () => {
  assert.equal(getGa4FederationOptions({ GA4_SERVICE_ACCOUNT: '{}' }), null);
});

test('refuses partial, mixed, cross-environment, and non-ECS federation configurations', () => {
  assert.throws(() => getGa4FederationOptions({ ...staging, GA4_FEDERATION_SERVICE_ACCOUNT: '' }), /both/);
  assert.throws(() => getGa4FederationOptions({ ...staging, GA4_SERVICE_ACCOUNT: '{}' }), /one GA4/);
  assert.throws(() => getGa4FederationOptions({ ...staging, SNAPSHOT_ENVIRONMENT: 'production' }), /dedicated/);
  assert.throws(() => getGa4FederationOptions({ ...staging, AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: '//example.org/token' }), /ECS task/);
  assert.throws(() => getGa4FederationOptions({ ...staging, GA4_FEDERATION_AUDIENCE: 'https://example.org' }), /audience/);
  assert.throws(() => getGa4FederationOptions({ ...staging, GA4_FEDERATION_SERVICE_ACCOUNT: 'example.org/path' }), /service-account email/);
});


test('accepts a separate provider for the production collector', () => {
  const productionAudience = audience.replaceAll('staging', 'production');
  const options = getGa4FederationOptions({ ...staging, SNAPSHOT_ENVIRONMENT: 'production', GA4_FEDERATION_AUDIENCE: productionAudience });
  assert.equal(options?.audience, productionAudience);
});
