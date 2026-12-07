import { markdownToText, type ParsedAiAnswer } from './match.ts';

export const GEMINI_MODEL = 'gemini-4-hydrogen';

interface GeminiInteraction {
  status?: string;
  model?: string;
  steps?: { type: string; content?: { type: string; text?: string }[] }[];
}

export async function askGemini(
  key: string, model: string, prompt: string, request: typeof fetch = fetch
): Promise<ParsedAiAnswer & { model: string }> {
  const response = await request('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(180_000),
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20' },
    body: JSON.stringify({ model, input: prompt, store: false, generation_config: { max_output_tokens: 4096 } })
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Gemini HTTP ${response.status}.`);
  }
  const interaction = await response.json() as GeminiInteraction;
  if (interaction?.status !== 'completed' || !Array.isArray(interaction.steps)) {
    throw new Error('Gemini did not finish the answer.');
  }
  const text = interaction.steps.filter((step) => step?.type === 'model_output')
    .flatMap((step) => Array.isArray(step.content) ? step.content : [])
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text).join('\n\n');
  // Google Search grounding has separate usage terms for collecting and analyzing results.
  // Sample direct model answers and leave citation coverage unavailable for Gemini.
  return { model: typeof interaction.model === 'string' && interaction.model.trim() ? interaction.model : model,
    text: markdownToText(text), citations: [] };
}
