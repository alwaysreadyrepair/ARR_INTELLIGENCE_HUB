/* Weather-to-demand alert triggers (growth module 2). Thresholds are business rules, not NWS products: they say when
 * ARR should get ready for a demand spike. The Hub only raises the alert and the checklist; it never changes ad budgets,
 * schedules or stock itself. */

export const ALERT_RULES = {
  cold: {
    /** A forecast low at or below this, within the first `lowWithinDays` forecast days, fires a cold alert. */
    lowF: 10,
    lowWithinDays: 3,
    /** Or: forecast heating degree days over the next `hddDays` days at or above this share of the 1991–2020 normal. */
    hddDays: 7,
    hddShareOfNormal: 1.3,
    /** The share rule only counts in the heating season: a normal of at least this many HDD a day (Nov–Mar in
     *  Chicago). 130% of a June normal is a cool week, not a demand spike. */
    minNormalHddPerDay: 20
  },
  firstFreeze: {
    /** The first forecast low at or below this after `seasonStart` (month, day), when no observed low has reached it yet. */
    lowF: 32,
    seasonStart: { month: 9, day: 1 }
  },
  heat: {
    /** Highs at or above this on at least `consecutiveDays` days in a row. */
    highF: 92,
    consecutiveDays: 2
  },
  /** An alert repeats only when its event gets worse by at least this much; otherwise one alert per event. */
  worse: { coldLowDropF: 5, heatHighRiseF: 3 },
  /** Triggers on the same kind whose dates come within this many days of an alerted event belong to that event. */
  sameEventGapDays: 1,
  /** No alert email between these local hours; one raised then waits for `quietHours.end`. */
  quietHours: { start: 21, end: 7, timeZone: 'America/Chicago' }
} as const;

export type AlertKind = 'cold' | 'first-freeze' | 'heat';

export const ALERT_TITLES: Record<AlertKind, string> = {
  cold: 'Cold snap',
  'first-freeze': 'First freeze of the season',
  heat: 'Heat wave'
};

/** What to do before the event. Each item is a person's call; the Hub changes none of these. */
export const ALERT_CHECKLIST: Record<AlertKind, string[]> = {
  cold: [
    'Raise Google Ads and Local Services Ads budgets for heating terms',
    'Raise Meta budgets for no-heat and furnace repair campaigns',
    'Extend phone coverage, including early mornings and the weekend',
    'Confirm the on-call schedule and who covers overflow',
    'Stock igniters, flame sensors, inducer motors and pressure switches on every truck'
  ],
  'first-freeze': [
    'Raise Google Ads and Local Services Ads budgets for heating terms',
    'Raise Meta budgets for furnace tune-up and no-heat campaigns',
    'Extend phone coverage for the first cold mornings',
    'Confirm the on-call schedule',
    'Stock igniters and flame sensors on every truck'
  ],
  heat: [
    'Raise Google Ads and Local Services Ads budgets for cooling terms',
    'Raise Meta budgets for AC repair campaigns',
    'Extend phone coverage into the evening',
    'Confirm the on-call schedule and who covers overflow',
    'Stock capacitors, contactors and condenser fan motors on every truck'
  ]
};
