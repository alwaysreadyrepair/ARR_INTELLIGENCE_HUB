import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { collectAnalytics, GA4_SCOPE, type AnalyticsConfig } from '../src/lib/analytics/ga4.ts';
import { getGa4FederationOptions, getFederatedGa4Token } from '../src/lib/analytics/federation.ts';
import { accessToken, parseServiceAccount } from '../src/lib/seo/gsc.ts';
import { snapshotFile } from '../src/lib/snapshots.ts';

function required(key: string) {
  const value = process.env[key]?.trim();
  if (!value) throw new Error(`Set ${key} before collecting GA4 data.`);
  return value;
}

function action(kind: 'LEAD' | 'CALL') {
  const event = process.env[`GA4_${kind}_EVENT`]?.trim();
  const from = process.env[`GA4_${kind}_FROM`]?.trim();
  if (!event && !from) return undefined;
  if (!event || !/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(event) || !from || !validDate(from)) {
    throw new Error(`Set GA4_${kind}_EVENT and its first verified date, GA4_${kind}_FROM (YYYY-MM-DD), together.`);
  }
  return { event, from };
}

function validDate(value: string) {
  return /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

async function main() {
  const config: AnalyticsConfig = {
    propertyId: required('GA4_PROPERTY_ID'), streamId: required('GA4_STREAM_ID'),
    timeZone: required('GA4_TIME_ZONE'), lead: action('LEAD'), call: action('CALL'),
    leadKeyEventFrom: process.env.GA4_LEAD_KEY_EVENT_FROM?.trim() || undefined
  };
  if (!/^\d+$/.test(config.propertyId) || !/^\d+$/.test(config.streamId)) {
    throw new Error('GA4_PROPERTY_ID and GA4_STREAM_ID must be numeric IDs.');
  }
  if (config.lead && config.call?.event === config.lead.event) {
    throw new Error('Use distinct GA4 events for confirmed inquiries and phone clicks.');
  }
  if (config.leadKeyEventFrom && (!config.lead || !validDate(config.leadKeyEventFrom))) {
    throw new Error('GA4_LEAD_KEY_EVENT_FROM needs a valid date (YYYY-MM-DD) and a configured lead event.');
  }
  const federation = getGa4FederationOptions(process.env);
  const token = federation
    ? await getFederatedGa4Token(federation)
    : await accessToken(parseServiceAccount(required('GA4_SERVICE_ACCOUNT'), 'GA4_SERVICE_ACCOUNT'), fetch, GA4_SCOPE);
  const snapshot = await collectAnalytics(config, token);
  const file = snapshotFile('analytics');
  const temporary = `${file}.${randomUUID()}.tmp`;
  await mkdir('.analytics', { recursive: true });
  try {
    await writeFile(temporary, JSON.stringify(snapshot, null, 2), { mode: 0o600 });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
  console.log(`Collected GA4 ${snapshot.current.period.start} through ${snapshot.current.period.end} (${snapshot.timeZone}).`);
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'GA4 collection failed.');
  process.exitCode = 1;
});
