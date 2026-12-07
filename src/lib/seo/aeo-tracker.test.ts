import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { planTracker, collectTrackerRun, summarizeTrackerRun } from './aeo-tracker.ts';
import { collectTrackerAccess } from './aeo-access.ts';
import { GET } from '../../pages/seo/export/[report].csv.ts';
import { getRepositories } from '../../repositories/index.ts';
import { validateSnapshot } from '../snapshots.ts';

test('the tracker CSV reads its own saved run and escapes provider text for spreadsheets', async () => {
  const date = '2026-12-06T12:00:00Z';
  const job = planTracker({ engines: ['grok'], languages: ['es'], repeats: 1 })[0]!;
  const geminiJob = planTracker({ engines: ['gemini'], languages: ['es'], repeats: 1 })[0]!;
  const run = await collectTrackerRun([job, geminiJob], async () => ({ model: 'test-model', text: '=provider text', citations: [] }), date);
  const failedRun = { date: '2026-12-07T12:00:00Z', answers: [{ ...job, status: 'failed' }] };
  const repos = getRepositories({ SEO_DATA_SOURCE: 'snapshot' }, async (kind) => kind === 'aeo'
    ? { version: 1, takenAt: failedRun.date, access: null, runs: [failedRun, run] } : null);
  const download = async (runDate: string) => GET({ params: { report: 'aeo-tracker' }, url: new URL(`https://hub.test/seo/export/aeo-tracker.csv?run=${encodeURIComponent(runDate)}`), locals: { repos } } as unknown as Parameters<typeof GET>[0]);
  const response = await download(date);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Content-Disposition') ?? '', /arr-aeo-2026-12-06.csv/);
  const csv = await response.text();
  assert.match(csv, /grok,es,.*,test-model,no,no,'=provider text,/);
  assert.match(csv, /gemini,es,.*,test-model,no,,'=provider text,/);
  assert.equal((await download(failedRun.date)).status, 404);
  assert.equal((await download('2026-12-05T12:00:00Z')).status, 404);
  const gemini = summarizeTrackerRun(run, []).find((row) => row.engine === 'gemini');
  assert.equal(gemini?.cited, null);
  assert.equal(gemini?.citationRate, null);
});

test('paid collector supports a credential-free dry run and refuses an insufficient sample cap', () => {
  const command = (flag: string) => spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/aeo-refresh.ts',
    '--answers', '--engines=grok', '--languages=es', flag], { encoding: 'utf8', env: {} });
  const preview = command('--dry-run');
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /8 answer samples/);
  const refused = command('--max-samples=7');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /exceeds the approved sample cap/);
});

test('ARR prompts expand by language, selected engines and repetitions without changing their local scope', () => {
  const plan = planTracker({ languages: ['en', 'es'], engines: ['grok'], repeats: 2 });
  assert.equal(plan.length, 32);
  const local = plan.filter((job) => job.promptId === 'furnace-out-oak-lawn');
  assert.deepEqual(local.map((job) => [job.engine, job.language, job.city, job.repeat]), [
    ['grok', 'en', 'Oak Lawn', 1], ['grok', 'en', 'Oak Lawn', 2],
    ['grok', 'es', 'Oak Lawn', 1], ['grok', 'es', 'Oak Lawn', 2]
  ]);
  assert.match(local[2]!.prompt, /horno.*Oak Lawn/i);
  assert.throws(() => planTracker({ languages: ['en'], engines: ['grok'], repeats: 0 }), /repeat/i);
});

test('an engine failure is excluded from citation rates and only comparable runs report loss', async () => {
  const jobs = planTracker({ languages: ['en'], engines: ['grok'], repeats: 3 }).slice(0, 3);
  const source = { url: 'https://www.alwaysreadyrepair.com/ac', domain: 'alwaysreadyrepair.com', title: null };
  const previous = await collectTrackerRun(jobs, async (job) => {
    if (job.repeat === 3) throw new Error('temporary failure');
    return { model: 'grok-test', text: 'Local HVAC options.', citations: [source] };
  }, '2026-12-05T12:00:00Z');
  const current = await collectTrackerRun(jobs, async (job) => {
    if (job.repeat === 3) throw new Error('private vendor error');
    return { model: 'grok-test', text: 'Always Ready Repair is one option.', citations: [] };
  }, '2026-12-06T12:00:00Z');
  const [score] = summarizeTrackerRun(current, [previous]);
  assert.deepEqual(score, { engine: 'grok', answered: 2, cited: 0, mentioned: 2, failed: 1, citationRate: 0, previousRate: 1, lostAll: true });
  assert.equal(summarizeTrackerRun(current, [{ ...previous, answers: previous.answers.slice(1) }])[0]?.lostAll, false);
  assert.equal(JSON.stringify(current).includes('private vendor error'), false);
});

test('an ARR citation keeps its saved evidence when it appears after the source limit', async () => {
  const job = planTracker({ engines: ['grok'], languages: ['en'], repeats: 1 })[0]!;
  const makeCitation = (url: string) => ({ url, domain: 'alwaysreadyrepair.com', title: null });
  const sources = Array.from({ length: 30 }, (_, index) => makeCitation(`https://hvac.example/${index}`));
  const { answers: [answer] } = await collectTrackerRun([job], async () => ({
    model: 'fixture', text: 'HVAC companies in Orland Park.', citations: [
      ...sources, makeCitation('https://hvac.example/0?utm_source=dup'),
      makeCitation('https://user:password@alwaysreadyrepair.com/'),
      makeCitation('https://alwaysreadyrepair.com/ac?utm_campaign=fixture#section')
    ]
  }));
  assert.equal(answer?.status, 'answered');
  assert.equal(answer.cited, true);
  assert.equal(answer.sources.length, 30);
  assert.equal(answer.sources.at(-1), 'https://alwaysreadyrepair.com/ac');
  assert.equal(answer.sources.filter((url) => url === 'https://hvac.example/0').length, 1);

  const lookalike = await collectTrackerRun([job], async () => ({
    model: 'fixture', text: 'HVAC companies in Orland Park.', citations: [
      makeCitation('https://alwaysreadyrepair.com.other.example/'),
      makeCitation('https://user:password@alwaysreadyrepair.com/'),
      makeCitation('javascript:alert(1)')
    ]
  }));
  assert.deepEqual(lookalike.answers[0], { ...job, model: 'fixture', text: 'HVAC companies in Orland Park.',
    status: 'answered', cited: false, mentioned: false, sources: ['https://alwaysreadyrepair.com.other.example/'] });
});

test('snapshot validation checks source URLs and the evidence for citation claims', async () => {
  const job = planTracker({ engines: ['grok'], languages: ['en'], repeats: 1 })[0]!;
  const date = '2026-12-06T12:00:00Z';
  const answer = { ...job, status: 'answered', model: 'fixture', mentioned: false, cited: true,
    text: 'HVAC companies in Orland Park.', sources: ['https://alwaysreadyrepair.com/'] };
  const withAnswers = (...answers: object[]) => ({ version: 1, takenAt: date, access: null, runs: [{ date, answers }] });
  assert.deepEqual(validateSnapshot('aeo', withAnswers(answer)), withAnswers(answer));
  for (const sources of [[], ['https://alwaysreadyrepair.com.other.example/'],
    ['https://user@alwaysreadyrepair.com/'], ['javascript:alert(1)']]) {
    assert.throws(() => validateSnapshot('aeo', withAnswers({ ...answer, sources })), /valid tracker data/);
  }
  assert.throws(() => validateSnapshot('aeo', withAnswers({ ...answer, cited: false })), /valid tracker data/);
  assert.throws(() => validateSnapshot('aeo', withAnswers(answer, answer)), /valid tracker data/);
  assert.throws(() => validateSnapshot('aeo', withAnswers({ ...answer, model: ' ' })), /valid tracker data/);
  assert.throws(() => validateSnapshot('aeo', withAnswers()), /valid tracker data/);
  assert.doesNotThrow(() => validateSnapshot('aeo', { ...withAnswers(), runs: [] }));
});

test('direct access distinguishes a selective HTTP denial from missing site access', async () => {
  const seen: string[] = [];
  const request: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    seen.push(url.hostname);
    const ua = new Headers(options?.headers).get('User-Agent') ?? '';
    if (url.pathname === '/llms.txt') return new Response(null, { status: 302, headers: { Location: 'https://outside.example/llms.txt' } });
    if (url.pathname === '/' && ua.includes('GPTBot')) return new Response('blocked', { status: 403 });
    if (url.pathname === '/robots.txt') return new Response('User-agent: *\nContent-Signal: search=yes', { headers: { 'Content-Type': 'text/plain' } });
    return new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } });
  };
  const result = await collectTrackerAccess(request, '2026-12-06T12:00:00Z');
  assert.deepEqual([...new Set(seen)], ['www.alwaysreadyrepair.com']);
  assert.equal(result.crawlers.find((row) => row.path === '/' && row.agent === 'GPTBot')?.outcome, 'restricted');
  assert.equal(result.crawlers.find((row) => row.path === '/llms.txt' && row.agent === 'GPTBot')?.outcome, 'inconclusive');
  assert.equal(result.readiness.find((row) => row.label === 'Content-Signal')?.outcome, 'found');
  assert.equal(result.readiness.find((row) => row.label === 'llms.txt')?.outcome, 'inconclusive');
  assert.equal(result.readiness.find((row) => row.label === 'Security contact')?.outcome, 'missing');
});
