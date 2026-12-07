import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const oldDate = '2024-01-01T12:00:00.000Z';

function collect(kind: 'aeo', prior: object | null, args: string[], fakeFetch: string, env: NodeJS.ProcessEnv = {}) {
  const root = mkdtempSync(join(tmpdir(), 'arr-report-collector-'));
  try {
    const script = `${kind}-refresh.ts`;
    const source = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
    mkdirSync(join(root, 'scripts'));
    copyFileSync(source(`scripts/${script}`), join(root, 'scripts', script));
    symlinkSync(source('src'), join(root, 'src'), 'dir');
    writeFileSync(join(root, 'package.json'), '{"type":"module"}');
    writeFileSync(join(root, 'fake-fetch.mjs'), `globalThis.fetch = ${fakeFetch}`);
    const output = join(root, `.${kind}`);
    const file = join(output, 'snapshot.json');
    const before = prior === null ? null : JSON.stringify(prior);
    if (before !== null) {
      mkdirSync(output);
      writeFileSync(file, before);
    }
    const run = spawnSync(process.execPath, ['--experimental-strip-types', '--import', './fake-fetch.mjs', `scripts/${script}`, ...args], {
      cwd: root,
      encoding: 'utf8',
      timeout: 10_000,
      env: {
        ...env
      }
    });
    assert.ifError(run.error);
    const after = existsSync(file) ? readFileSync(file, 'utf8') : null;
    return { before, after, changedHistory: existsSync(join(output, 'history')), status: run.status, stdout: run.stdout, stderr: run.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const grokArgs = ['--answers', '--engines=grok', '--max-samples=8'];
const aeo = { version: 1, takenAt: oldDate, access: { date: oldDate, crawlers: [], readiness: [] }, runs: [] };

test('a total AEO failure preserves a saved snapshot and cannot seed a first snapshot', () => {
  for (const previous of [null, aeo]) {
    const run = collect('aeo', previous, grokArgs, 'async () => new Response(null, { status: 503 })', { XAI_API_KEY: 'fixture' });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stdout, /0 answered, 8 failed/);
    assert.equal(run.after, run.before);
  }
});

test('a Gemini response with incomplete status cannot publish partial answer text', () => {
  const run = collect('aeo', aeo, ['--answers', '--engines=gemini', '--max-samples=8'], `async () => Response.json({
    status: 'incomplete', model: 'gemini-fixture', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Partial answer.' }] }]
  })`, { GEMINI_API_KEY: 'fixture' });
  assert.equal(run.status, 1, run.stderr);
  assert.equal(run.after, run.before);
});

test('AEO keeps partial runs with a successful answer and retains prior crawler checks', () => {
  const run = collect('aeo', aeo, grokArgs, `async (url, request) => {
    const body = JSON.parse(request.body);
    if (url !== 'https://api.x.ai/v1/responses' || !body.input.includes('best')) return new Response(null, { status: 503 });
    return Response.json({ status: 'completed', model: 'fixture-grok', output: [{ type: 'message', content: [
      { type: 'output_text', text: 'Always Ready Repair can help.', annotations: [
        { type: 'url_citation', url: 'https://www.alwaysreadyrepair.com/' }
      ] }
    ] }] });
  }`, { XAI_API_KEY: 'fixture' });
  assert.equal(run.status, 0, run.stderr);
  const snapshot = JSON.parse(run.after!);
  assert.deepEqual(snapshot.access, aeo.access);
  const answers = snapshot.runs[0].answers;
  assert.ok(answers.some((row: { status: string }) => row.status === 'failed'));
  assert.ok(answers.some((row: { status: string; cited?: boolean }) => row.status === 'answered' && row.cited));
});

test('the AEO collector samples all four selected providers with offline responses', () => {
  const run = collect('aeo', null, ['--answers', '--max-samples=32'], `async (input, request) => {
    const url = new URL(input);
    const headers = new Headers(request?.headers);
    const body = JSON.parse(request.body);
    const text = 'Always Ready Repair can help.';
    const link = 'https://www.alwaysreadyrepair.com/';
    if (url.hostname === 'generativelanguage.googleapis.com' && headers.get('x-goog-api-key') === 'fixture-gemini' &&
        headers.get('api-revision') === '2026-05-20' && body.model === 'gemini-fixture' && body.store === false &&
        !body.tools && typeof body.input === 'string') {
      return Response.json({ status: 'completed', model: 'gemini-served', steps: [
        { type: 'thought', summary: [{ type: 'text', text: 'Ignore thought.' }] },
        { type: 'model_output', content: [{ type: 'text', text }] }
      ] });
    }
    if (url.hostname === 'api.anthropic.com' && headers.get('authorization') === 'Bearer fixture-anthropic') {
      return Response.json({ stop_reason: 'end_turn', model: 'claude-served', usage: { input_tokens: 1, output_tokens: 1 },
        content: [{ type: 'text', text, citations: [{ type: 'web_search_result_location', url: link }] }] });
    }
    if (['api.openai.com', 'api.x.ai'].includes(url.hostname)) {
      return Response.json({ status: 'completed', model: url.hostname, output: [{ type: 'message', content: [
        { type: 'output_text', text, annotations: [{ type: 'url_citation', url: link }] }
      ] }] });
    }
    return new Response(null, { status: 400 });
  }`, { GEMINI_API_KEY: 'fixture-gemini', GEMINI_MODEL: 'gemini-fixture', OPENAI_API_KEY: 'fixture-openai',
    ANTHROPIC_API_KEY: 'fixture-anthropic', XAI_API_KEY: 'fixture-grok' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /32 answered, 0 failed/);
  const answers = JSON.parse(run.after!).runs[0].answers;
  assert.deepEqual(answers.slice(0, 4).map(({ engine, model, mentioned, cited, text }: Record<string, unknown>) =>
    [engine, model, mentioned, cited, text]), [
    ['chatgpt', 'api.openai.com', true, true, 'Always Ready Repair can help.'],
    ['claude', 'claude-served', true, true, 'Always Ready Repair can help.'],
    ['grok', 'api.x.ai', true, true, 'Always Ready Repair can help.'],
    ['gemini', 'gemini-served', true, null, 'Always Ready Repair can help.']
  ]);
});
