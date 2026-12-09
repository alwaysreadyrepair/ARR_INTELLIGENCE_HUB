/* Rivals watched every month for Palos Park and Orland Park, even when they don't show up in our tracked searches.
 * Add { domain, name } entries; domains without "www.". Names are taken from each site's homepage title.
 *
 * Seeded 2026-12-08 from Semrush "Organic Research > Competitors" for alwaysreadyrepair.com (US database): the top 10
 * by Semrush competitor relevance (shared organic keywords). alwaysreadyhvac.com (an ARR domain) was left out. */
export const NAMED_RIVALS: { domain: string; name: string }[] = [
  { domain: 'anyseasonhvac.com', name: 'Any Season HVAC' },
  { domain: 'windycitymechanical.com', name: 'Windy City Mechanical' },
  { domain: 'bzheatair.com', name: 'B & Z Heating and Air' },
  { domain: 'southsuburbanheating.com', name: 'South Suburban Heating and Air Conditioning' },
  { domain: 'comfortzoneservice.com', name: 'Comfort Zone Service' },
  { domain: 'doornbos.com', name: 'Doornbos Heating and Air Conditioning' },
  { domain: 'polarheatingandair.com', name: 'Polar Heating & Air Conditioning' },
  { domain: 'air-rite.com', name: 'Air-Rite Heating & Cooling' },
  { domain: 'heatmedics.com', name: 'Heat Medics' },
  { domain: 'twobrothersmechanicalinc.com', name: 'Two Brothers Mechanical' }
];

/** How many competitors from the SEO leaderboard to watch, besides the named rivals. */
export const WATCH_TOP_N = 8;

/** Months of history kept in the watch snapshot. */
export const WATCH_MONTHS_KEPT = 24;
