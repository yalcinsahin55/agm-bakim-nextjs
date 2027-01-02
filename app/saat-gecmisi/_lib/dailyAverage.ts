export interface DailyAverage {
  observed: number;
  displayed: number;
}

const MILLISECONDS_PER_DAY = 86_400_000;
const MINIMUM_SPAN_DAYS = 1 / 24;
const MAX_DISPLAYED_HOURS_PER_DAY = 24;

export function calculateDailyAverage(totalDelta: number, spanMs: number): DailyAverage {
  const spanDaysPrecise = Math.max(spanMs / MILLISECONDS_PER_DAY, MINIMUM_SPAN_DAYS);
  const observed = totalDelta / spanDaysPrecise;

  return {
    observed,
    displayed: Math.min(observed, MAX_DISPLAYED_HOURS_PER_DAY),
  };
}
