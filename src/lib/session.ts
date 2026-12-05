/* Map a verified Cognito access token to the Hub's user and familiar role names. */
export const ROLES = ['viewer', 'analyst', 'operator', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export interface HubUser {
  id: string;
  name: string;
  role: Role;
  /** True for the dev stub. The shell shows a banner while this is set. */
  stub: boolean;
}

/** Local `astro dev` only. The production build always requires sign-in. */
export const DEV_USER: HubUser = { id: 'dev', name: 'Dev session', role: 'admin', stub: true };

export function userFromClaims(claims: Record<string, unknown>): HubUser | null {
  const groups = claims['cognito:groups'];
  if (!Array.isArray(groups) || typeof claims.sub !== 'string' || !claims.sub) return null;
  const role = ROLES.findLast((name) => groups.includes(name));
  if (!role) return null;
  const username = claims.username;
  // Email-only Cognito pools assign internal usernames that are not useful account labels.
  const name = typeof username === 'string' && username && username !== claims.sub &&
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(username) ? username : 'ARR team member';
  return { id: claims.sub, name, role, stub: false };
}
