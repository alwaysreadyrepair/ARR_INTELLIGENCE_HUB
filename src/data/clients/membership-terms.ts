/* Membership tune-up seasons and list windows for /clients/members. Assumed from the handoff; confirm against
 * Sera's plan terms and change them here. Months are 1–12, inclusive, America/Chicago. */
import type { TuneUpSeason } from '../../domain/clients.ts';

export const TUNE_UP_SEASONS: Record<TuneUpSeason, { label: string; from: number; to: number }> = {
  heating: { label: 'Heating tune-up', from: 9, to: 11 },
  cooling: { label: 'Cooling tune-up', from: 3, to: 5 }
};

export const MEMBER_WINDOWS = { expiringSoonDays: 30, expiringLaterDays: 60, lapsedDays: 90 } as const;

/** The day the Sera mirror starts: visits and events before it are not in the Hub. */
export const MIRROR_START = '2026-11-20';
