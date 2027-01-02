export const FORECAST_DAILY_ENGINE_HOURS = 24;

/** Missing and malformed legacy values keep the historic 24h/day assumption. */
export function effectiveForecastDailyEngineHours(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= FORECAST_DAILY_ENGINE_HOURS
    ? parsed
    : FORECAST_DAILY_ENGINE_HOURS;
}

/** Returns null when calendar forecasting is disabled for this engine. */
export function forecastDaysFromRemainingHours(
  remainingHours: number,
  dailyEngineHours = FORECAST_DAILY_ENGINE_HOURS,
): number | null {
  const effectiveDailyHours = effectiveForecastDailyEngineHours(dailyEngineHours);
  if (effectiveDailyHours === 0) return null;
  return Math.ceil(Math.max(Number.isFinite(remainingHours) ? remainingHours : 0, 0) / effectiveDailyHours);
}
