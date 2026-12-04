/* Gemini answers straight from Google's Gemini API, grounded with Google Search. The Gemini counterpart of
 * openai.ts and claude.ts: the prompt as a homeowner would type it, no system prompt.
 *
 * The API has no searcher-location option for Google Search grounding, so the place comes only from the prompt (every
 * tracked prompt names a town). Grounded sources come back as vertexaisearch redirect links whose `title` is the
 * site's domain, so a citation's URL is rebuilt from that domain: enough to tell whether ARR's site was cited.
 * Only the refresh script calls this; billed calls are never retried. */

import { citationsFrom, markdownToText, type ParsedAiAnswer } from './match.ts';
import { costOf, type DirectAnswer, type ModelPrice } from './openai.ts';

export const GEMINI_URL = (model: string) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

export function geminiRequest(prompt: string) {
  return { contents: [{ role: 'user', parts: [{ text: prompt }] }], tools: [{ google_search: {} }] };
}

type Item = Record<string, unknown>;
const obj = (v: unknown): Item => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Item) : {});
const list = (v: unknown): Item[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Item[]) : []);
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const DOMAIN = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i;

/** Answer text, the sources its sentences rest on, token use and search count from a generateContent body. */
export function parseGeminiResponse(body: unknown): { answer: ParsedAiAnswer; inputTokens: number; outputTokens: number; searches: number; complete: boolean } {
  const cand = list(obj(body).candidates)[0] ?? {};
  const md = list(obj(cand.content).parts).map((p) => (typeof p.text === 'string' ? p.text : '')).join('');
  const meta = obj(cand.groundingMetadata);
  const chunks = list(meta.groundingChunks).map((c) => obj(c.web));
  // Cited = a chunk some sentence points to, the same rule as Claude's citations; read-but-unused sources are left out.
  const used = new Set(list(meta.groundingSupports).flatMap((s) => (Array.isArray(s.groundingChunkIndices) ? s.groundingChunkIndices : [])));
  const cites = chunks
    .filter((_, i) => used.has(i))
    .map((w) => (typeof w.title === 'string' ? w.title.trim().toLowerCase() : ''))
    .filter((d) => DOMAIN.test(d))
    .map((d) => ({ url: `https://${d}/`, title: d }));
  const usage = obj(obj(body).usageMetadata);
  return {
    answer: { text: markdownToText(md), citations: citationsFrom(cites) },
    inputTokens: n(usage.promptTokenCount) + n(usage.toolUsePromptTokenCount),
    // Thinking tokens bill at the output rate.
    outputTokens: n(usage.candidatesTokenCount) + n(usage.thoughtsTokenCount),
    // Google bills every query the model runs; webSearchQueries is the closest count the response gives.
    searches: Array.isArray(meta.webSearchQueries) ? meta.webSearchQueries.length : 0,
    complete: cand.finishReason === 'STOP'
  };
}

/** One prompt, one answer. Throws with Google's own message on an error status. */
export async function askGemini(apiKey: string, model: string, prompt: string, price: ModelPrice, f: typeof fetch = fetch): Promise<DirectAnswer> {
  const res = await f(GEMINI_URL(model), {
    method: 'POST',
    headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(geminiRequest(prompt)),
    signal: AbortSignal.timeout(180_000)
  });
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string }; modelVersion?: string };
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${body.error?.message ?? 'request failed'}`);
  const p = parseGeminiResponse(body);
  return { ...p.answer, model: typeof body.modelVersion === 'string' ? body.modelVersion : model, usd: costOf(price, p.inputTokens, p.outputTokens, p.searches), searches: p.searches, complete: p.complete };
}
