export const TRACKER_ENGINES = ['chatgpt', 'claude', 'grok', 'gemini'] as const;
export const TRACKER_LANGUAGES = ['en', 'es'] as const;
export type TrackerEngine = typeof TRACKER_ENGINES[number];
export type TrackerLanguage = typeof TRACKER_LANGUAGES[number];

export interface TrackerOptions {
  engines: TrackerEngine[];
  languages: TrackerLanguage[];
  repeats: number;
}

export interface TrackerJob {
  engine: TrackerEngine;
  language: TrackerLanguage;
  promptId: string;
  prompt: string;
  city: string;
  repeat: number;
}

export type TrackerAnswer = TrackerJob & (
  | { status: 'answered'; model: string; mentioned: boolean; cited: boolean | null; text: string; sources: string[] }
  | { status: 'failed' }
);

export interface TrackerRun {
  date: string;
  answers: TrackerAnswer[];
}

export const hasTrackerAnswers = (run: TrackerRun) => run.answers.some((answer) => answer.status === 'answered');

export interface CrawlerCheck {
  path: string;
  agent: string;
  status: number | null;
  browserStatus: number | null;
  outcome: 'reachable' | 'restricted' | 'inconclusive' | 'site-unavailable';
}

export interface ReadinessCheck {
  label: string;
  outcome: 'found' | 'missing' | 'inconclusive';
}

export interface TrackerAccess {
  date: string;
  crawlers: CrawlerCheck[];
  readiness: ReadinessCheck[];
}

export interface AeoTrackerSnapshot {
  version: 1;
  takenAt: string;
  access: TrackerAccess | null;
  runs: TrackerRun[];
}
