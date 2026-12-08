import type { WeatherNormal, WeatherObservation } from '../domain/types.ts';
import type { WeatherRepository } from '../repositories/types.ts';
import { ALERT_RULES, ALERT_TITLES, type AlertKind } from '../data/weather/alerts.ts';
import { dailyNormal } from './weather.ts';

/* Weather-to-demand alerts (growth module 2). Pure functions, so the same rules run on a live forecast and in a dry
 * run over past NOAA observations. Every trigger carries the inputs that fired it, so the banner and email can show
 * exactly how it was reached. Degree days for a forecast day use the NOAA convention: base 65°F on (high + low) / 2. */

export interface DayTemps { date: string; highF: number | null; lowF: number | null }

export interface Trigger {
  kind: AlertKind;
  title: string;
  /** Which rule fired, in words, e.g. "Low of -22°F on Jan 30, within 3 days". */
  reason: string;
  /** Forecast days the event covers. */
  start: string;
  end: string;
  /** Coldest forecast low (cold, freeze) or hottest high (heat) in the window: the measure "worse" compares. */
  peakF: number;
  peakDate: string;
  /** Degree days over the forecast window against the 1991–2020 normal for the same days. */
  degreeDays: { kind: 'HDD' | 'CDD'; value: number; normal: number; days: number } | null;
}

const RULES = ALERT_RULES;
const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const gapDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
export const shortDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function degreeDays(days: DayTemps[], normals: WeatherNormal[], kind: 'HDD' | 'CDD') {
  const full = days.filter((d) => d.highF != null && d.lowF != null);
  if (full.length === 0 || normals.length === 0) return null;
  let value = 0, normal = 0;
  for (const d of full) {
    const avg = (d.highF! + d.lowF!) / 2;
    value += kind === 'HDD' ? Math.max(0, 65 - avg) : Math.max(0, avg - 65);
    const n = dailyNormal(d.date, normals);
    normal += kind === 'HDD' ? n.hdd : n.cdd;
  }
  return { kind, value: Math.round(value), normal: Math.round(normal), days: full.length };
}

/** First day of the freeze season a date falls in (Sep 1 of this year, or of last year before September). */
export function freezeSeasonStart(today: string): string {
  const { month, day } = RULES.firstFreeze.seasonStart;
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const year = m >= month ? y : y - 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Evaluate the trigger rules over a forecast that starts on `today`.
 * `observedLowsThisSeason` are the observed lows since the freeze season began; pass null when they aren't available,
 * and the first-freeze rule is skipped rather than guessed.
 */
export function evaluateTriggers(input: { today: string; forecast: DayTemps[]; normals: WeatherNormal[]; observedLowsThisSeason: number[] | null }): Trigger[] {
  const days = input.forecast.filter((d) => d.date >= input.today).sort((a, b) => a.date.localeCompare(b.date)).slice(0, RULES.cold.hddDays);
  if (days.length === 0) return [];
  const out: Trigger[] = [];
  const lows = days.filter((d) => d.lowF != null) as (DayTemps & { lowF: number })[];
  const coldest = lows.reduce<(typeof lows)[number] | null>((m, d) => (!m || d.lowF < m.lowF ? d : m), null);

  // Cold: an extreme low soon, or a heating load well above normal for the week.
  const soon = lows.filter((d) => gapDays(input.today, d.date) < RULES.cold.lowWithinDays && d.lowF <= RULES.cold.lowF);
  const hdd = degreeDays(days, input.normals, 'HDD');
  const hddHigh = hdd && hdd.days >= RULES.cold.hddDays && hdd.normal >= hdd.days * RULES.cold.minNormalHddPerDay && hdd.value >= hdd.normal * RULES.cold.hddShareOfNormal;
  if (coldest && (soon.length > 0 || hddHigh)) {
    const first = soon.reduce<(typeof soon)[number] | null>((m, d) => (!m || d.lowF < m.lowF ? d : m), null);
    const reasons = [
      first && `low of ${first.lowF}°F on ${shortDate(first.date)}, within ${RULES.cold.lowWithinDays} days`,
      hddHigh && `${hdd.value} heating degree days over ${hdd.days} days, ${Math.round((hdd.value / hdd.normal) * 100)}% of normal`
    ].filter(Boolean) as string[];
    const cold = lows.filter((d) => d.lowF <= RULES.cold.lowF);
    out.push({
      kind: 'cold', title: ALERT_TITLES.cold, reason: cap(reasons.join('; ')),
      start: hddHigh ? days[0]!.date : cold[0]!.date, end: hddHigh ? days.at(-1)!.date : cold.at(-1)!.date,
      peakF: coldest.lowF, peakDate: coldest.date, degreeDays: hdd
    });
  }

  // First freeze: only when this season hasn't frozen yet, and never before the season starts.
  const season = freezeSeasonStart(input.today);
  const unfrozen = input.observedLowsThisSeason != null && !input.observedLowsThisSeason.some((l) => l <= RULES.firstFreeze.lowF);
  const freeze = lows.find((d) => d.date >= season && d.lowF <= RULES.firstFreeze.lowF);
  if (unfrozen && freeze && Number(input.today.slice(5, 7)) >= RULES.firstFreeze.seasonStart.month) {
    out.push({
      kind: 'first-freeze', title: ALERT_TITLES['first-freeze'], reason: `First forecast low at or below ${RULES.firstFreeze.lowF}°F since ${shortDate(season)}: ${freeze.lowF}°F on ${shortDate(freeze.date)}`,
      start: freeze.date, end: freeze.date, peakF: freeze.lowF, peakDate: freeze.date, degreeDays: hdd
    });
  }

  // Heat: a run of hot days.
  let run: DayTemps[] = [], best: DayTemps[] = [];
  for (const d of days) {
    const hot = d.highF != null && d.highF >= RULES.heat.highF && (run.length === 0 || gapDays(run.at(-1)!.date, d.date) === 1);
    run = hot ? [...run, d] : d.highF != null && d.highF >= RULES.heat.highF ? [d] : [];
    if (run.length > best.length) best = run;
  }
  if (best.length >= RULES.heat.consecutiveDays) {
    const peak = best.reduce((m, d) => (d.highF! > m.highF! ? d : m));
    out.push({
      kind: 'heat', title: ALERT_TITLES.heat, reason: `${best.length} days in a row at or above ${RULES.heat.highF}°F, peaking at ${peak.highF}°F on ${shortDate(peak.date)}`,
      start: best[0]!.date, end: best.at(-1)!.date, peakF: peak.highF!, peakDate: peak.date, degreeDays: degreeDays(days, input.normals, 'CDD')
    });
  }
  return out;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** An alert that went out (or would have), with the event it belongs to. */
export interface SentAlert { kind: AlertKind; sentOn: string; why: 'new' | 'worse'; trigger: Trigger; eventEnd: string; peakF: number }

/**
 * Decide which triggers become alerts: one per event, and again only when the event gets worse (a colder low or a
 * hotter high by the configured margin). `sent` is the alert history; returns the new alerts and the updated history.
 */
export function planAlerts(triggers: Trigger[], sent: SentAlert[], today: string): { send: SentAlert[]; history: SentAlert[] } {
  const history = sent.map((s) => ({ ...s }));
  const send: SentAlert[] = [];
  for (const t of triggers) {
    const prev = [...history].reverse().find((s) => s.kind === t.kind && gapDays(s.eventEnd, t.start) <= RULES.sameEventGapDays);
    if (prev) {
      prev.eventEnd = t.end > prev.eventEnd ? t.end : prev.eventEnd;
      const worse = t.kind === 'cold' ? t.peakF <= prev.peakF - RULES.worse.coldLowDropF
        : t.kind === 'heat' ? t.peakF >= prev.peakF + RULES.worse.heatHighRiseF
        : false; // a first freeze happens once a season
      if (!worse) continue;
      const alert: SentAlert = { kind: t.kind, sentOn: today, why: 'worse', trigger: t, eventEnd: prev.eventEnd, peakF: t.peakF };
      prev.peakF = t.peakF;
      send.push(alert);
      history.push({ ...alert });
      continue;
    }
    const alert: SentAlert = { kind: t.kind, sentOn: today, why: 'new', trigger: t, eventEnd: t.end, peakF: t.peakF };
    send.push(alert);
    history.push({ ...alert });
  }
  return { send, history };
}

/**
 * Dry run over past observations: on each day from `from` to `to`, treat the next days of observations as if they had
 * been the forecast (a perfect forecast, so it shows what the rules do, not forecast skill) and record what would
 * have been sent.
 */
export function dryRun(obs: WeatherObservation[], normals: WeatherNormal[], from: string, to: string): SentAlert[] {
  const sorted = [...obs].sort((a, b) => a.date.localeCompare(b.date));
  let history: SentAlert[] = [];
  const fired: SentAlert[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const forecast = sorted.filter((o) => o.date >= day).slice(0, RULES.cold.hddDays).map((o) => ({ date: o.date, highF: o.tMaxF, lowF: o.tMinF }));
    const season = freezeSeasonStart(day);
    const prior = sorted.filter((o) => o.date >= season && o.date < day);
    const seasonCovered = prior.length > 0 && prior[0]!.date <= addDays(season, 2);
    const triggers = evaluateTriggers({ today: day, forecast, normals, observedLowsThisSeason: seasonCovered ? prior.map((o) => o.tMinF) : null });
    const plan = planAlerts(triggers, history, day);
    history = plan.history;
    fired.push(...plan.send);
  }
  return fired;
}

/** Dates (inclusive) covered by alerted events, for marking alert days on a chart. */
export function alertDays(alerts: SentAlert[]): Set<string> {
  const out = new Set<string>();
  for (const a of alerts) for (let d = a.trigger.start; d <= a.eventEnd; d = addDays(d, 1)) out.add(d);
  return out;
}

/** Local hour in the alert time zone. */
function localHour(at: Date): number {
  return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: RULES.quietHours.timeZone }).format(at));
}

/** When an alert raised at `raisedAt` may be emailed: now, or the end of quiet hours (local time) if raised during them. */
export function deliveryTime(raisedAt: Date): Date {
  const { start, end } = RULES.quietHours;
  const h = localHour(raisedAt);
  if (h >= end && h < start) return raisedAt;
  // Step forward a minute at a time to the first local minute of the `end` hour; DST-safe without a tz library.
  let t = new Date(Math.ceil(raisedAt.getTime() / 60_000) * 60_000);
  while (localHour(t) !== end) t = new Date(t.getTime() + 60_000);
  return t;
}

/** Live triggers for one weather area: today's forecast, the normals, and this season's observed lows. */
export async function currentTriggers(weather: WeatherRepository, areaId: string, now: Date) {
  const today = now.toISOString().slice(0, 10);
  const season = freezeSeasonStart(today);
  const [forecast, normals, seasonObs] = await Promise.all([
    weather.forecast(areaId),
    weather.normals(areaId),
    weather.observations(areaId, season, addDays(today, -1)).catch(() => null)
  ]);
  if (!forecast || forecast.periods.length === 0) return null;
  const covered = seasonObs && seasonObs.length > 0 && seasonObs[0]!.date <= addDays(season, 2);
  const triggers = evaluateTriggers({
    today, forecast: forecast.periods, normals,
    observedLowsThisSeason: covered ? seasonObs.map((o) => o.tMinF) : null
  });
  return { triggers, forecast, hasNormals: new Set(normals.map((n) => n.month)).size === 12 };
}
