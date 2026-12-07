import type { SearchConsoleData, SeoBrand } from '../../domain/seo.ts';
import { change, gscOpportunities, gscWeekly } from './stats.ts';

/** Site-wide totals include queries Google withholds. Opportunities only use reported non-brand terms. */
export function searchConsoleOverview(data: SearchConsoleData, brand?: SeoBrand) {
  const { current, previous } = data.totals;
  const clickRate = current.impressions > 0 ? current.ctr : null;
  return {
    clicks: current.clicks,
    impressions: current.impressions,
    clickRate,
    clickChange: change(current.clicks, previous.clicks),
    impressionChange: change(current.impressions, previous.impressions),
    clickRateChange: clickRate != null && previous.impressions > 0 ? change(clickRate, previous.ctr) : null,
    weeks: gscWeekly(data.daily).slice(-12),
    opportunities: brand ? gscOpportunities(data.queries, brand, 5) : null
  };
}
