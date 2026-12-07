export interface RybbitAttribution {
  landingPage: string | null;
  channel: string | null;
  bookingSessions: number;
  contactSessions: number;
}

export interface RybbitSnapshot {
  version: 1;
  takenAt: string;
  coverage: { start: string; end: string };
  attribution: RybbitAttribution[];
}
