/* Small helpers that turn chart data into the one-line answer a panel gives (its takeaway) and into KPI change
 * indicators. They only describe what the data shows: no change is reported without a real baseline. */

export interface Delta {
  /** e.g. "+6 pts since last refresh". Carries its own sign, so meaning never rests on colour. */
  text: string;
  dir: 'up' | 'down' | 'flat';
  /** Whether this direction is good news. Omit for neutral movements (weather), which stay grey. */
  good?: boolean;
}

/** Change in percentage points between two shares (0–1). `upIsGood` sets the colour; null when either is missing. */
export function pointsDelta(now: number | null, prev: number | null, since: string, upIsGood = true): Delta | undefined {
  if (now == null || prev == null || !Number.isFinite(now) || !Number.isFinite(prev)) return undefined;
  const pts = Math.round((now - prev) * 100);
  const dir = pts > 0 ? 'up' : pts < 0 ? 'down' : 'flat';
  return { text: `${pts > 0 ? '+' : pts < 0 ? '−' : '±'}${Math.abs(pts)} pts ${since}`, dir, good: dir === 'flat' ? undefined : (dir === 'up') === upIsGood };
}

/** Percent above (+) or below (−) a normal, rounded; null when the normal is zero. */
export const vsNormal = (actual: number, normal: number): number | null => (normal > 0 ? Math.round(((actual - normal) / normal) * 100) : null);

/** A neutral change indicator against a climate normal: weather is neither good nor bad news. */
export function normalDelta(actual: number, normal: number): Delta | undefined {
  const p = vsNormal(actual, normal);
  if (p == null) return undefined;
  return { text: p === 0 ? 'at normal' : `${p > 0 ? '+' : '−'}${Math.abs(p)}% vs normal`, dir: p > 0 ? 'up' : p < 0 ? 'down' : 'flat' };
}

/** "18% above normal" / "6% below normal" / "right at normal". */
export function normalPhrase(actual: number, normal: number): string | null {
  const p = vsNormal(actual, normal);
  if (p == null) return null;
  return p === 0 ? 'right at normal' : `${Math.abs(p)}% ${p > 0 ? 'above' : 'below'} normal`;
}

/** How closely two series move together, in words, for a Pearson r. Correlation only, never cause. */
export function correlationWord(r: number | null): string | null {
  if (r == null || !Number.isFinite(r)) return null;
  const a = Math.abs(r);
  const strength = a >= 0.7 ? 'closely' : a >= 0.4 ? 'loosely' : 'barely';
  return r < 0 && a >= 0.4 ? `inversely (${strength})` : strength;
}

/** Share of homes built before `year`, among homes with a known year; null when none are known. */
export function shareBuiltBefore(byDecade: { decade: number; homes: number }[], year: number): number | null {
  const known = byDecade.reduce((s, d) => s + d.homes, 0);
  if (known === 0) return null;
  return byDecade.filter((d) => d.decade + 10 <= year).reduce((s, d) => s + d.homes, 0) / known;
}

/** Mentioned ÷ answered summed over engines (one refresh of a mention trend); null when nothing was answered. */
export function mentionShare(byEngine: Record<string, { mentioned: number; answered: number }> | undefined): number | null {
  if (!byEngine) return null;
  const rows = Object.values(byEngine);
  const answered = rows.reduce((s, r) => s + r.answered, 0);
  return answered ? rows.reduce((s, r) => s + r.mentioned, 0) / answered : null;
}

/** Index of the largest value (first one on ties); -1 for an empty list. */
export const peakIndex = (values: number[]): number => values.reduce((best, v, i) => (best < 0 || v > values[best]! ? i : best), -1);
