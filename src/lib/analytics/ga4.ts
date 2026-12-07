import type { AnalyticsPeriod, AnalyticsSnapshot, LeadAttribution } from '../../domain/analytics.ts';
import { SITE_DOMAIN } from '../../data/seo/targets.ts';
import { windows } from '../seo/gsc.ts';

export const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';

interface MeasuredAction {
  event: string;
  from: string;
}

export interface AnalyticsConfig {
  propertyId: string;
  streamId: string;
  timeZone: string;
  lead?: MeasuredAction;
  leadKeyEventFrom?: string;
  call?: MeasuredAction;
}

interface ReportRow {
  dimensionValues?: { value?: string }[];
  metricValues?: { value?: string }[];
}

interface Report {
  metricHeaders?: { name?: string }[];
  rows?: ReportRow[];
  rowCount?: number;
  metadata?: {
    timeZone?: string;
    subjectToThresholding?: boolean;
    dataLossFromOtherRow?: boolean;
    samplingMetadatas?: unknown[];
    dataTruncationReasons?: unknown[];
  };
}

const DAY = 86_400_000;
const ATTRIBUTION_LIMIT = 100;
const exact = (fieldName: string, value: string) => ({
  filter: { fieldName, stringFilter: { matchType: 'EXACT', value, caseSensitive: true } }
});
const publicSite = {
  filter: { fieldName: 'hostName', inListFilter: { values: [SITE_DOMAIN, `www.${SITE_DOMAIN}`], caseSensitive: false } }
};

function metric(row: ReportRow, index: number): number {
  const raw = row.metricValues?.[index]?.value;
  const value = Number(raw);
  if (typeof raw !== 'string' || raw.trim() === '' || !Number.isFinite(value) || value < 0) {
    throw new Error('GA4 returned an invalid metric value.');
  }
  return value;
}

function measuredPeriod(period: AnalyticsPeriod, action: MeasuredAction): AnalyticsPeriod | null {
  if (action.from > period.end) return null;
  return { ...period, start: period.start < action.from ? action.from : period.start };
}

function reportLimited(report: Report) {
  const meta = report.metadata;
  return Boolean(meta?.subjectToThresholding || meta?.dataLossFromOtherRow ||
    meta?.samplingMetadatas?.length || meta?.dataTruncationReasons?.length);
}

function parseAttribution(row: ReportRow): LeadAttribution | null {
  const [page, group] = row.dimensionValues ?? [];
  const landingPage = page?.value ?? '';
  const channel = group?.value || '(not set)';
  if (!/^(?:\/(?:[a-z0-9_-]+\/?)*|\(not set\))$/i.test(landingPage)) return null;
  return { landingPage, channel, leads: metric(row, 0) };
}

export async function collectAnalytics(
  config: AnalyticsConfig,
  token: string,
  request: typeof fetch = fetch,
  now = new Date()
): Promise<AnalyticsSnapshot> {
  const { lead, leadKeyEventFrom, call, propertyId, streamId, timeZone } = config;
  const today = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone }).format(now);
  const lastDay = new Date(Date.parse(`${today}T00:00:00Z`) - 3 * DAY).toISOString().slice(0, 10);
  const { period: { start, end }, previous } = windows(lastDay, 30);
  const current = { start, end };
  const endpoint = `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  async function send<T>(path: string, body?: object): Promise<T> {
    const response = await request(endpoint + path, {
      headers, method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(30_000)
    });
    if (!response.ok) throw new Error(`GA4 request failed (${response.status}). Check API access, property and stream settings.`);
    return await response.json() as T;
  }

  async function report(period: AnalyticsPeriod, metrics: string[], event?: string, dimensions?: string[], websiteOnly = false) {
    const stream = exact('streamId', streamId);
    // Offline Hub leads use the same event name and stream but have a Hub page location.
    const expressions = [stream, ...(event ? [exact('eventName', event)] : []),
      ...(websiteOnly || (event && event === lead?.event) ? [publicSite] : [])];
    const result = await send<Report>(':runReport', {
      dateRanges: [{ startDate: period.start, endDate: period.end }],
      metrics: metrics.map((name) => ({ name })),
      dimensionFilter: expressions.length === 1 ? stream : { andGroup: { expressions } },
      ...(dimensions && {
        dimensions: dimensions.map((name) => ({ name })),
        orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
        limit: ATTRIBUTION_LIMIT
      })
    });
    if (!Array.isArray(result?.metricHeaders) || result.metricHeaders.length !== metrics.length ||
        !metrics.every((name, index) => result.metricHeaders?.[index]?.name === name) ||
        (result.rows !== undefined && !Array.isArray(result.rows))) {
      throw new Error('GA4 returned an invalid report.');
    }
    if (result.metadata?.timeZone && result.metadata.timeZone !== timeZone) {
      throw new Error('GA4 reporting timezone differs from GA4_TIME_ZONE.');
    }
    return result;
  }

  const rateName = lead && `sessionKeyEventRate:${lead.event}`;
  const metadata = lead && lead.from <= start && leadKeyEventFrom && leadKeyEventFrom <= start
    ? await send<{ metrics?: { apiName?: string }[] }>('/metadata')
    : null;
  const canReportRate = Boolean(rateName && metadata?.metrics?.some((m) => m.apiName === rateName));
  const websiteSessionRate = Boolean(lead && !leadKeyEventFrom);

  async function actionReport(action: MeasuredAction | undefined, window: AnalyticsPeriod, includeSessions = false) {
    const actionPeriod = action && measuredPeriod(window, action);
    if (!action || !actionPeriod) return null;
    const data = await report(actionPeriod, includeSessions ? ['eventCount', 'sessions'] : ['eventCount'], action.event);
    const row = data.rows?.[0];
    return { period: actionPeriod, count: row ? metric(row, 0) : 0,
      sessions: includeSessions ? (row ? metric(row, 1) : 0) : null, limited: reportLimited(data) };
  }

  async function summarize(window: AnalyticsPeriod) {
    const rate = rateName && canReportRate && lead && lead.from <= window.start &&
      leadKeyEventFrom && leadKeyEventFrom <= window.start ? rateName : null;
    const countLeadSessions = websiteSessionRate && lead && lead.from <= window.start;
    const [traffic, leadData, callData] = await Promise.all([
      report(window, ['sessions', 'engagedSessions', ...(rate ? [rate] : [])], undefined, undefined, websiteSessionRate),
      actionReport(lead, window, Boolean(countLeadSessions)),
      actionReport(call, window)
    ]);
    const row = traffic.rows?.[0];
    const sessions = row ? metric(row, 0) : null;
    const trafficLimited = reportLimited(traffic);
    let sessionRate = null;
    if (row && sessions && sessions > 0) {
      if (rate) sessionRate = metric(row, 2);
      else if (leadData?.sessions != null && leadData.sessions <= sessions && !trafficLimited && !leadData.limited) {
        sessionRate = leadData.sessions / sessions;
      }
    }
    return {
      period: window, sessions, engagedSessions: row ? metric(row, 1) : null,
      leads: row && leadData ? { period: leadData.period, count: leadData.count, sessionRate } : null,
      calls: row && callData ? { period: callData.period, count: callData.count } : null,
      limited: trafficLimited || Boolean(leadData?.limited || callData?.limited)
    };
  }

  const leadPeriod = lead && measuredPeriod(current, lead);
  const [currentSummary, previousSummary, details] = await Promise.all([
    summarize(current), summarize(previous),
    lead && leadPeriod ? report(leadPeriod, ['eventCount'], lead.event, ['landingPage', 'sessionDefaultChannelGroup']) : null
  ]);
  if (currentSummary.sessions === null) throw new Error('GA4 returned no current traffic row. Verify that the selected stream has report data.');
  const rows = details?.rows ?? [];
  const attribution = rows.map(parseAttribution).filter((row) => row !== null);
  return {
    version: 1, takenAt: now.toISOString(), timeZone,
    current: currentSummary, previous: previousSummary, attribution,
    attributionLimited: details !== null && (reportLimited(details) || (details.rowCount ?? 0) > rows.length || attribution.length < rows.length)
  };
}
