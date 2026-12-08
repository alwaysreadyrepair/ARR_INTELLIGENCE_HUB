/* Rivals Jason names for Palos Park and Orland Park, watched every month even when they don't show up in our tracked
 * searches. Add { domain, name } entries; domains without "www.". Empty until Jason names them (handoff module 7). */
export const NAMED_RIVALS: { domain: string; name: string }[] = [];

/** How many competitors from the SEO leaderboard to watch, besides the named rivals. */
export const WATCH_TOP_N = 8;

/** Months of history kept in the watch snapshot. */
export const WATCH_MONTHS_KEPT = 24;
