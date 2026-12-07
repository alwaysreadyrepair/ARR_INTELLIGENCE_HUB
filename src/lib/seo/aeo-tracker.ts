import { TRACKER_ENGINES, TRACKER_LANGUAGES, type TrackerAnswer, type TrackerJob, type TrackerOptions, type TrackerRun } from '../../domain/aeo.ts';
import { BRAND, PROMPTS } from '../../data/seo/targets.ts';
import { citationsFrom, matchBrand, ownedDomain, type ParsedAiAnswer } from './match.ts';

export const TRACKER_LABELS = { chatgpt: 'ChatGPT', claude: 'Claude', grok: 'Grok', gemini: 'Gemini' } as const;
export const TRACKER_SOURCE_LIMIT = 30;

export function trackerSourceUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return null;
  const url = URL.parse(value);
  return url && !url.username && !url.password ? url : null;
}

export function trackerCitesArr(sources: string[]): boolean {
  return sources.some((source) => {
    const url = trackerSourceUrl(source);
    return url && ownedDomain(url.hostname, BRAND.domain);
  });
}

const LOCAL_PROMPTS = {
  'best-hvac-orland': ['Orland Park', '¿Cuál es la mejor empresa de calefacción y aire acondicionado en Orland Park, Illinois?'],
  'furnace-cost-south-suburbs': ['Orland Park', '¿Cuánto cuesta un horno de calefacción nuevo en los suburbios del sur de Chicago y qué empresas publican sus precios?'],
  'upfront-pricing-tinley': ['Tinley Park', '¿Qué empresas de calefacción y aire acondicionado cerca de Tinley Park, Illinois, publican sus precios en línea?'],
  'furnace-out-oak-lawn': ['Oak Lawn', 'Mi horno de calefacción dejó de funcionar en Oak Lawn, Illinois. ¿Quién puede venir hoy?'],
  'ac-replace-palos': ['Palos Heights', '¿Cuál es la mejor empresa para reemplazar el aire acondicionado central en Palos Heights, Illinois?'],
  'heat-pump-chicago-suburbs': ['Orland Park', '¿Conviene instalar una bomba de calor en los suburbios de Chicago y quién las instala cerca de Orland Park?'],
  'boiler-homer-glen': ['Homer Glen', '¿Quién da mantenimiento y repara calderas cerca de Homer Glen, Illinois?'],
  'maintenance-plan-mokena': ['Mokena', '¿Qué empresas de calefacción y aire acondicionado cerca de Mokena, Illinois, ofrecen un buen plan de mantenimiento?']
} as const;

export function planTracker({ engines, languages, repeats }: TrackerOptions): TrackerJob[] {
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 3) throw new Error('Choose 1 to 3 repeats.');
  if (!engines.length || engines.some((engine) => !TRACKER_ENGINES.includes(engine))) throw new Error('Choose at least one supported engine.');
  if (!languages.length || languages.some((language) => !TRACKER_LANGUAGES.includes(language))) throw new Error('Choose English, Spanish, or both.');
  return PROMPTS.flatMap((prompt) => {
    const local = LOCAL_PROMPTS[prompt.id as keyof typeof LOCAL_PROMPTS];
    if (!local) throw new Error(`Set the city and Spanish translation for ${prompt.id}.`);
    const [city, spanish] = local;
    return [...new Set(engines)].flatMap((engine) => [...new Set(languages)].flatMap((language) =>
      Array.from({ length: repeats }, (_, index) => ({
        engine, language, city, promptId: prompt.id, prompt: language === 'es' ? spanish : prompt.text, repeat: index + 1
      }))));
  });
}

type AskTracker = (job: TrackerJob) => Promise<ParsedAiAnswer & { model: string }>;

export async function collectTrackerRun(jobs: TrackerJob[], ask: AskTracker, date = new Date().toISOString()): Promise<TrackerRun> {
  const answers = await mapTrackerJobs<TrackerJob, TrackerAnswer>(jobs, 3, async (job) => {
    try {
      const answer = await ask(job);
      const text = answer.text.trim().slice(0, 12_000);
      const model = answer.model.trim();
      if (!text || !model) return { ...job, status: 'failed' };
      const citations = job.engine === 'gemini' ? [] : citationsFrom(answer.citations.filter(({ url }) => trackerSourceUrl(url)));
      const kept = citations.slice(0, TRACKER_SOURCE_LIMIT);
      if (!kept.some(({ domain }) => ownedDomain(domain, BRAND.domain))) {
        const owned = citations.slice(TRACKER_SOURCE_LIMIT).find(({ domain }) => ownedDomain(domain, BRAND.domain));
        if (owned) kept[TRACKER_SOURCE_LIMIT - 1] = owned;
      }
      const sources = kept.map(({ url }) => url);
      const { mentioned, cited } = matchBrand({ text, citations: kept }, BRAND);
      return { ...job, status: 'answered', model, mentioned, cited: job.engine === 'gemini' ? null : cited, text, sources };
    } catch {
      return { ...job, status: 'failed' };
    }
  });
  return { date, answers };
}

export async function mapTrackerJobs<T, R>(jobs: readonly T[], concurrency: number, collect: (job: T) => Promise<R>) {
  const rows = new Array<R>(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (next < jobs.length) {
      const index = next++;
      rows[index] = await collect(jobs[index]!);
    }
  }));
  return rows;
}

const comparable = (rows: TrackerAnswer[]) => JSON.stringify(rows.map(({ prompt, city, language, repeat }) => [prompt, city, language, repeat]).sort());

export function summarizeTrackerRun(run: TrackerRun, history: TrackerRun[]) {
  return TRACKER_ENGINES.filter((engine) => run.answers.some((row) => row.engine === engine)).map((engine) => {
    const rows = run.answers.filter((row) => row.engine === engine);
    const answered = rows.filter((row) => row.status === 'answered');
    const cited = engine === 'gemini' ? null : answered.filter((row) => row.cited).length;
    const previous = history.filter((item) => item.date < run.date).toSorted((a, b) => b.date.localeCompare(a.date))
      .map((item) => item.answers.filter((row) => row.engine === engine))
      .find((prior) => comparable(prior) === comparable(rows));
    const previousAnswered = previous?.filter((row) => row.status === 'answered') ?? [];
    const sameCoverage = answered.length > 0 && comparable(answered) === comparable(previousAnswered);
    const previousRate = sameCoverage && cited !== null ? previousAnswered.filter((row) => row.cited).length / previousAnswered.length : null;
    return { engine, answered: answered.length, cited, mentioned: answered.filter((row) => row.mentioned).length,
      failed: rows.length - answered.length, citationRate: cited !== null && answered.length ? cited / answered.length : null,
      previousRate, lostAll: cited === 0 && previousRate !== null && previousRate > 0 };
  });
}

export function topTrackerSources(run: TrackerRun): { domain: string; answers: number }[] {
  const counts = new Map<string, number>();
  for (const row of run.answers) {
    if (row.status !== 'answered' || row.cited) continue;
    const domains = new Set(row.sources.map((url) => new URL(url).hostname.replace(/^www\./, '')));
    for (const domain of domains) counts.set(domain, (counts.get(domain) ?? 0) + 1);
  }
  return [...counts].map(([domain, answers]) => ({ domain, answers })).sort((a, b) => b.answers - a.answers || a.domain.localeCompare(b.domain)).slice(0, 10);
}

export function trackerRunCommand(options: TrackerOptions, limit: number, destination: 'local' | 'seed' | 'publish') {
  const command = destination === 'local' ? 'npm run aeo:refresh --' : `npm run refresh:publish -- aeo${destination === 'seed' ? ' --first-run' : ''}`;
  return `${command} --answers --engines=${options.engines.join(',')} --languages=${options.languages.join(',')} --repeats=${options.repeats} --max-samples=${limit}`;
}
