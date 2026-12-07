export interface AnalyticsPeriod {
  start: string;
  end: string;
}

export interface WebsiteActions {
  period: AnalyticsPeriod;
  count: number;
}

export interface AnalyticsSummary {
  period: AnalyticsPeriod;
  sessions: number | null;
  engagedSessions: number | null;
  leads: (WebsiteActions & { sessionRate: number | null }) | null;
  calls: WebsiteActions | null;
  limited: boolean;
}

export interface LeadAttribution {
  landingPage: string;
  channel: string;
  leads: number;
}

export interface AnalyticsSnapshot {
  version: 1;
  takenAt: string;
  timeZone: string;
  current: AnalyticsSummary;
  previous: AnalyticsSummary;
  attribution: LeadAttribution[];
  attributionLimited: boolean;
}
