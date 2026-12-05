import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { isLocalHost, safeNext } from './access.ts';
import { userFromClaims, type HubUser } from './session.ts';

export interface AuthEnv {
  COGNITO_ISSUER?: string;
  COGNITO_DOMAIN?: string;
  COGNITO_CLIENT_ID?: string;
  HUB_ORIGIN?: string;
}

export interface Tokens { access: string; refresh: string; expiresIn: number }

export const LOGIN_LIFETIME = 300;
export interface LoginFlow { state: string; verifier: string; nonce: string; next: string; expiresAt: number }

type Failure = { status: 'invalid' } | { status: 'unavailable' };
/** An unconfigured or unreachable service fails closed without treating a valid session as signed out. */
export type Check = { status: 'ok'; user: HubUser } | { status: 'forbidden' } | Failure;
export type Grant = { status: 'ok'; tokens: Tokens } | Failure;
type LoginGrant = Extract<Check, { status: 'ok' }> & { tokens: Tokens } | Exclude<Check, { status: 'ok' }>;

export interface Auth {
  origin: string;
  providerOrigin: string;
  logoutUrl: string;
  beginSignIn(next: string): { url: string; flow: LoginFlow };
  signIn(code: string, state: string, flow: LoginFlow): Promise<LoginGrant>;
  verify(access: string): Promise<Check>;
  refresh(refresh: string): Promise<Grant>;
  signOut(refresh: string): Promise<void>;
}

const random = () => randomBytes(32).toString('base64url');
const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const fitsCookie = (value: unknown): value is string => isText(value) && encodeURIComponent(value).length <= 3800;

export function matchesLoginState(flow: LoginFlow, state: string): boolean {
  if (flow.expiresAt <= Date.now() || state.length !== flow.state.length) return false;
  const received = Buffer.from(state);
  const issued = Buffer.from(flow.state);
  return received.length === issued.length && timingSafeEqual(received, issued);
}

const INVALID_TOKEN = new Set([
  'ERR_JOSE_ALG_NOT_ALLOWED', 'ERR_JWS_INVALID', 'ERR_JWT_INVALID', 'ERR_JWT_EXPIRED',
  'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWKS_NO_MATCHING_KEY', 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED'
]);
const tokenFailure = (error: unknown): Failure =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' && INVALID_TOKEN.has(error.code)
    ? { status: 'invalid' }
    : { status: 'unavailable' };

function authConfig(env: AuthEnv) {
  const issuer = URL.parse(env.COGNITO_ISSUER?.trim() ?? '');
  const provider = URL.parse(env.COGNITO_DOMAIN?.trim() ?? '');
  const hub = URL.parse(env.HUB_ORIGIN?.trim() ?? '');
  const clientId = env.COGNITO_CLIENT_ID?.trim();
  if (!issuer || !provider || !hub || !clientId || !/^[a-zA-Z0-9]+$/.test(clientId)) return null;
  const region = issuer.hostname.match(/^cognito-idp\.([a-z\d-]+)\.amazonaws\.com$/)?.[1];
  const providerRegion = provider.hostname.match(/^[a-z\d-]+\.auth\.([a-z\d-]+)\.amazoncognito\.com$/)?.[1];
  const pool = issuer.pathname.slice(1);
  if (!region || providerRegion !== region || issuer.protocol !== 'https:' || issuer.port || provider.protocol !== 'https:' || provider.port ||
      !pool.startsWith(region + '_') || !/^[\w-]+$/.test(pool) || issuer.href !== issuer.origin + '/' + pool ||
      provider.href !== provider.origin + '/' || hub.href !== hub.origin + '/' ||
      (hub.protocol !== 'https:' && !(hub.protocol === 'http:' && isLocalHost(hub.hostname)))) return null;
  return { issuer: issuer.href, provider: provider.origin, origin: hub.origin, clientId };
}

const liveFetch: typeof fetch = (...args) => fetch(...args);
let cachedKeys: { issuer: string; get: ReturnType<typeof createRemoteJWKSet> } | undefined;
function signingKeys(issuer: string, fetcher: typeof fetch) {
  if (fetcher === liveFetch && cachedKeys?.issuer === issuer) return cachedKeys.get;
  const get = createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json'), { [customFetch]: fetcher });
  if (fetcher === liveFetch) cachedKeys = { issuer, get };
  return get;
}

type TokenResponse = { error?: unknown; token_type?: unknown; access_token?: unknown; refresh_token?: unknown; id_token?: unknown; expires_in?: unknown };

/** Validates the configured issuer, managed login domain and the one Hub origin used for callbacks. */
export function createAuth(env: AuthEnv, fetcher: typeof fetch = liveFetch): Auth | null {
  const config = authConfig(env);
  if (!config) return null;
  const { issuer, provider, origin, clientId } = config;
  const callback = origin + '/auth/callback';
  const keys = signingKeys(issuer, fetcher);
  const jwtOptions = { issuer, algorithms: ['RS256'], requiredClaims: ['exp', 'sub'] };
  const logoutUrl = new URL('/logout', provider);
  logoutUrl.search = new URLSearchParams({ client_id: clientId, logout_uri: origin + '/sign-in' }).toString();

  async function tokenGrant(params: Record<string, string>, previousRefresh?: string): Promise<Grant & { idToken?: string }> {
    try {
      const response = await fetcher(provider + '/oauth2/token', {
        method: 'POST',
        body: new URLSearchParams({ ...params, client_id: clientId }),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error'
      });
      const data = await response.json() as TokenResponse | null;
      if (!response.ok) return { status: response.status === 400 && data?.error === 'invalid_grant' ? 'invalid' : 'unavailable' };
      const refresh = data?.refresh_token ?? previousRefresh;
      if (data?.token_type !== 'Bearer' || !fitsCookie(data.access_token) || !fitsCookie(refresh) ||
          typeof data.expires_in !== 'number' || !Number.isInteger(data.expires_in) || data.expires_in <= 0 || data.expires_in > 86_400) {
        return { status: 'unavailable' };
      }
      return { status: 'ok', tokens: { access: data.access_token, refresh, expiresIn: data.expires_in },
        idToken: isText(data.id_token) ? data.id_token : undefined };
    } catch {
      return { status: 'unavailable' };
    }
  }

  async function verify(access: string): Promise<Check> {
    try {
      const { payload } = await jwtVerify(access, keys, jwtOptions);
      if (payload.token_use !== 'access' || payload.client_id !== clientId) return { status: 'invalid' };
      const user = userFromClaims(payload);
      return user ? { status: 'ok', user } : { status: 'forbidden' };
    } catch (error) {
      return tokenFailure(error);
    }
  }

  return {
    origin,
    providerOrigin: provider,
    logoutUrl: logoutUrl.href,
    beginSignIn(next) {
      const destination = safeNext(next);
      const flow = {
        state: random(), verifier: random(), nonce: random(),
        next: destination.length <= 1000 ? destination : '/',
        expiresAt: Date.now() + LOGIN_LIFETIME * 1000
      };
      const url = new URL('/oauth2/authorize', provider);
      url.search = new URLSearchParams({
        response_type: 'code', client_id: clientId, redirect_uri: callback, scope: 'openid',
        state: flow.state, nonce: flow.nonce, code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(flow.verifier).digest('base64url')
      }).toString();
      return { url: url.href, flow };
    },
    async signIn(code, state, flow) {
      if (!code || !matchesLoginState(flow, state)) return { status: 'invalid' };
      const grant = await tokenGrant({ grant_type: 'authorization_code', code, redirect_uri: callback, code_verifier: flow.verifier });
      if (grant.status !== 'ok') return grant;
      if (!grant.idToken) return { status: 'unavailable' };
      try {
        const { payload } = await jwtVerify(grant.idToken, keys, { ...jwtOptions, audience: clientId });
        if (payload.token_use !== 'id' || payload.nonce !== flow.nonce) return { status: 'invalid' };
        const session = await verify(grant.tokens.access);
        if (session.status !== 'ok') return session;
        if (payload.sub !== session.user.id) return { status: 'invalid' };
        return { ...session, tokens: grant.tokens };
      } catch (error) {
        return tokenFailure(error);
      }
    },
    verify,
    refresh: async (refresh) => {
      const grant = await tokenGrant({ grant_type: 'refresh_token', refresh_token: refresh }, refresh);
      return grant.status === 'ok' ? { status: 'ok', tokens: grant.tokens } : grant;
    },
    async signOut(refresh) {
      // The browser session is cleared and managed logout still runs if the revoke request is unavailable.
      await fetcher(provider + '/oauth2/revoke', {
        method: 'POST',
        body: new URLSearchParams({ token: refresh, client_id: clientId }),
        signal: AbortSignal.timeout(5_000),
        redirect: 'error'
      }).catch(() => undefined);
    }
  };
}

/** Verify the session, then refresh once if the access cookie is missing or invalid. */
export async function resolveSession(auth: Pick<Auth, 'verify' | 'refresh'>, access: string | undefined, refresh: string | undefined): Promise<Check & { tokens?: Tokens }> {
  if (access) {
    const check = await auth.verify(access);
    if (check.status !== 'invalid') return check;
  }
  if (!refresh) return { status: 'invalid' };
  const grant = await auth.refresh(refresh);
  if (grant.status !== 'ok') return grant;
  const check = await auth.verify(grant.tokens.access);
  // Keep a replacement refresh token when verification is temporarily unavailable so rotation stays recoverable.
  return check.status === 'ok' || check.status === 'unavailable' ? { ...check, tokens: grant.tokens } : check;
}
