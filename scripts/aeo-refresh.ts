/* ARR-only crawler/readiness checks and explicitly approved answer sampling. */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { AI_DIRECT, AI_SEARCH_LOCATION, SITE_DOMAIN } from '../src/data/seo/targets.ts';
import { hasTrackerAnswers, TRACKER_ENGINES, type AeoTrackerSnapshot, type TrackerEngine, type TrackerLanguage } from '../src/domain/aeo.ts';
import { decodeSnapshot, snapshotFile, validateSnapshot } from '../src/lib/snapshots.ts';
import { collectTrackerAccess } from '../src/lib/seo/aeo-access.ts';
import { collectTrackerRun, planTracker, TRACKER_LABELS } from '../src/lib/seo/aeo-tracker.ts';
import { askClaude, claudeClient, hasAnthropicCredentials } from '../src/lib/seo/claude.ts';
import { askGemini, GEMINI_MODEL } from '../src/lib/seo/gemini.ts';
import { askOpenAi, parseOpenAiResponse } from '../src/lib/seo/openai.ts';

async function askGrok(key: string, prompt: string) {
  const model = process.env.XAI_MODEL?.trim() || 'grok-4.7';
  const response = await fetch('https://api.x.ai/v1/responses', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(180_000),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: prompt, tools: [{ type: 'web_search' }], store: false, max_output_tokens: 4096 })
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Grok HTTP ${response.status}.`);
  }
  const body = await response.json() as { model?: string };
  const parsed = parseOpenAiResponse(body);
  if (!parsed.complete) throw new Error('Grok did not finish the answer.');
  return { ...parsed.answer, model: typeof body.model === 'string' ? body.model : model };
}

async function main() {
  const { values } = parseArgs({ options: {
    answers: { type: 'boolean' }, 'dry-run': { type: 'boolean' },
    engines: { type: 'string' }, languages: { type: 'string' }, repeats: { type: 'string' }, 'max-samples': { type: 'string' }
  } });
  const date = new Date().toISOString();
  const file = snapshotFile('aeo');
  let fresh: AeoTrackerSnapshot;
  if (values.answers) {
    const engines = (values.engines?.split(',') ?? [...TRACKER_ENGINES]) as TrackerEngine[];
    const languages = (values.languages?.split(',') ?? ['en']) as TrackerLanguage[];
    const jobs = planTracker({ engines, languages, repeats: Number(values.repeats ?? 1) });
    console.log(`${SITE_DOMAIN}: ${jobs.length} answer samples across ${new Set(jobs.map((job) => job.engine)).size} engines.`);
    if (values['dry-run']) return;
    const limit = Number(values['max-samples']);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Pass an explicit --max-samples from the approved run preview.');
    if (jobs.length > limit) throw new Error(`The plan for ${jobs.length} samples exceeds the approved sample cap of ${limit}.`);
    const openAiKey = process.env.OPENAI_API_KEY?.trim(), grokKey = process.env.XAI_API_KEY?.trim();
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    const selected = new Set(jobs.map((job) => job.engine));
    const configured = { chatgpt: !!openAiKey, claude: hasAnthropicCredentials(process.env), grok: !!grokKey, gemini: !!geminiKey };
    const missing = [...selected].filter((engine) => !configured[engine]);
    if (missing.length) throw new Error(`Selected providers need credentials: ${missing.map((engine) => TRACKER_LABELS[engine]).join(', ')}.`);
    const claude = selected.has('claude') ? claudeClient() : null;
    const previous = await readPrevious(file);
    const run = await collectTrackerRun(jobs, async ({ engine, prompt, city }) => {
      const location = { ...AI_SEARCH_LOCATION, city };
      if (engine === 'grok') return askGrok(grokKey!, prompt);
      if (engine === 'gemini') return askGemini(geminiKey!, process.env.GEMINI_MODEL?.trim() || GEMINI_MODEL, prompt);
      const direct = AI_DIRECT[engine];
      const answer = engine === 'chatgpt'
        ? await askOpenAi(openAiKey!, process.env.OPENAI_MODEL?.trim() || direct.model, prompt, location, direct.effort, direct.price)
        : await askClaude(claude!, process.env.ANTHROPIC_MODEL?.trim() || direct.model, prompt, location, direct.effort, direct.price);
      if (!answer.complete) throw new Error(`${TRACKER_LABELS[engine]} did not finish the answer.`);
      return answer;
    }, date);
    const failed = run.answers.filter((row) => row.status === 'failed').length;
    console.log(`${run.answers.length - failed} answered, ${failed} failed.`);
    if (!hasTrackerAnswers(run)) throw new Error('No AEO answers completed. The snapshot was preserved.');
    fresh = { version: 1, takenAt: date, access: previous?.access ?? null, runs: [run, ...(previous?.runs ?? []).filter(hasTrackerAnswers)].slice(0, 16) };
  } else {
    if (values.engines || values.languages || values.repeats || values['max-samples']) throw new Error('Answer options require --answers.');
    console.log(`${SITE_DOMAIN}: free crawler access and readiness checks.`);
    if (values['dry-run']) return;
    const previous = await readPrevious(file);
    fresh = { version: 1, takenAt: date, access: await collectTrackerAccess(fetch, date), runs: (previous?.runs ?? []).filter(hasTrackerAnswers) };
  }
  validateSnapshot('aeo', fresh);
  await mkdir('.aeo', { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(fresh), { mode: 0o600 });
  await rename(temporary, file);
  console.log(`Wrote ${file}.`);
}

async function readPrevious(file: string) {
  const raw = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  return raw === null ? null : decodeSnapshot('aeo', raw);
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Tracker refresh failed.');
  process.exitCode = 1;
});
