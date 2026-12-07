import { AwsClient, type AwsClientOptions } from 'google-auth-library';
import { GA4_SCOPE } from './ga4.ts';

type Environment = Record<string, string | undefined>;
const audiencePattern = /^\/\/iam\.googleapis\.com\/projects\/\d+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/;
const serviceAccountPattern = /^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/;
const ecsCredentialsPath = /^\/v2\/credentials\/[a-zA-Z0-9-]+$/;

export function getGa4FederationOptions(env: Environment, request: typeof fetch = fetch) {
  const audience = env.GA4_FEDERATION_AUDIENCE?.trim();
  const account = env.GA4_FEDERATION_SERVICE_ACCOUNT?.trim();
  if (!audience && !account) return null;
  if (!audience || !account) throw new Error('Set both GA4 federation settings.');
  if (env.GA4_SERVICE_ACCOUNT?.trim()) throw new Error('Configure only one GA4 credential source.');
  if (!audiencePattern.test(audience)) throw new Error('Invalid GA4 federation audience.');
  const environment = env.SNAPSHOT_ENVIRONMENT;
  if ((environment !== 'staging' && environment !== 'production') ||
      !audience.endsWith(`/workloadIdentityPools/arr-hub-${environment}-ga4/providers/aws-${environment}-ecs`)) {
    throw new Error('GA4 federation must use a provider dedicated to its snapshot environment.');
  }
  if (!serviceAccountPattern.test(account)) throw new Error('Invalid GA4 service-account email.');
  const path = env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI;
  const region = env.AWS_REGION;
  if (!path || !ecsCredentialsPath.test(path) || !region) {
    throw new Error('GA4 federation requires an ECS task role and AWS Region.');
  }
  return {
    audience,
    scopes: [GA4_SCOPE],
    subject_token_type: 'urn:ietf:params:aws:token-type:aws4_request',
    token_url: 'https://sts.googleapis.com/v1/token',
    service_account_impersonation_url:
      `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${account}:generateAccessToken`,
    aws_security_credentials_supplier: {
      getAwsRegion: async () => region,
      async getAwsSecurityCredentials() {
        const response = await request(`http://169.254.170.2${path}`, {
          redirect: 'error',
          signal: AbortSignal.timeout(5_000),
        });
        if (!response.ok) throw new Error('ECS task credentials are unavailable.');
        const { AccessKeyId, SecretAccessKey, Token, Expiration } = await response.json();
        if (typeof AccessKeyId !== 'string' || !AccessKeyId || typeof SecretAccessKey !== 'string' || !SecretAccessKey ||
            typeof Token !== 'string' || !Token || typeof Expiration !== 'string' || !(Date.parse(Expiration) > Date.now())) {
          throw new Error('GA4 federation requires valid temporary ECS task credentials.');
        }
        return { accessKeyId: AccessKeyId, secretAccessKey: SecretAccessKey, token: Token };
      },
    },
  } satisfies AwsClientOptions;
}

export async function getFederatedGa4Token(options: AwsClientOptions): Promise<string> {
  try {
    const { token } = await new AwsClient(options).getAccessToken();
    if (token) return token;
  } catch (cause) {
    // The underlying exchange request contains signed AWS credentials.
    const response = (cause as { response?: { status?: number; data?: { error?: string | { status?: string } } } })?.response;
    const error = response?.data?.error;
    const code = typeof error === 'string' ? error : error?.status;
    const detail = code && /^[a-zA-Z_]+$/.test(code) ? ` ${code}` : '';
    const status = Number.isInteger(response?.status) ? ` (HTTP ${response?.status}${detail})` : '';
    throw new Error(`GA4 federation could not obtain a Google access token${status}.`);
  }
  throw new Error('GA4 federation returned no Google access token.');
}
