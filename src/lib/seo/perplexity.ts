/* Perplexity answers straight from Perplexity's Agent API (its Sonar chat endpoint was retired on 2026-09-27), with
 * web search placed in ARR's area. Same rules as openai.ts: the homeowner's prompt, no system prompt, never retried.
 *
 * The Agent API answers in the OpenAI Responses shape, so the text and inline citations are read by
 * parseOpenAiResponse. When the answer carries no inline citations, its sources list stands in for them: the
 * Perplexity app shows that list under every answer. */

import { citationsFrom } from './match.ts';
import { costOf, parseOpenAiResponse, type DirectAnswer, type ModelPrice, type SearchLocation } from './openai.ts';

export const PERPLEXITY_URL = 'https://api.perplexity.ai/v1/agent';

export function perplexityRequest(model: string, prompt: string, where: SearchLocation) {
  return {
    model,
    input: prompt,
    tools: [{ type: 'web_search', search_type: 'fast', user_location: { country: where.country, region: where.region, city: where.city } }]
  };
}

type Item = Record<string, unknown>;
const list = (v: unknown): Item[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Item[]) : []);

export function parsePerplexityResponse(body: unknown, price: ModelPrice) {
  const p = parseOpenAiResponse(body);
  const output = list((body as Item | null)?.output);
  const sources = output.filter((o) => o.type === 'search_results').flatMap((o) => list(o.results));
  const searches = p.searches || output.filter((o) => o.type === 'search_results').length;
  const usage = ((body as Item | null)?.usage ?? {}) as Item;
  const listed = (usage.cost as Item | undefined)?.total_cost;
  return {
    answer: p.answer.citations.length ? p.answer : { ...p.answer, citations: citationsFrom(sources) },
    searches,
    // Perplexity's own list-price figure when it sends one; otherwise worked out from tokens and searches.
    usd: typeof listed === 'number' && Number.isFinite(listed) ? Math.round(listed * 10000) / 10000 : costOf(price, p.inputTokens, p.outputTokens, searches),
    complete: p.complete
  };
}

/** One prompt, one answer. Throws with Perplexity's own message on an error status. */
export async function askPerplexity(apiKey: string, model: string, prompt: string, where: SearchLocation, price: ModelPrice, f: typeof fetch = fetch): Promise<DirectAnswer> {
  const res = await f(PERPLEXITY_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(perplexityRequest(model, prompt, where)),
    signal: AbortSignal.timeout(180_000)
  });
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } | string; model?: string };
  if (!res.ok) throw new Error(`Perplexity ${res.status}: ${(typeof body.error === 'string' ? body.error : body.error?.message) ?? 'request failed'}`);
  const p = parsePerplexityResponse(body, price);
  return { ...p.answer, model: typeof body.model === 'string' ? body.model : model, usd: p.usd, searches: p.searches, complete: p.complete };
}
