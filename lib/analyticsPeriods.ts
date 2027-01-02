import { isDateKey, shiftDateKey, shiftMonthKey, turkeyDateEndExclusive, turkeyDateKey, turkeyDateStart, turkeyMonthEndExclusive } from "./turkeyCalendar.ts";

export type AnalyticsWorkPeriod = "week" | "month" | "3months" | "year" | "total";

type DateRangeOptions = {
  month?: string | null;
  weekStart?: string | null;
  from?: string | null;
  to?: string | null;
};

function monthStart(monthKey: string): Date | null {
  return /^\d{4}-\d{2}$/.test(monthKey) ? turkeyDateStart(`${monthKey}-01`) : null;
}

function currentExclusiveEnd(now: Date): Date {
  return new Date(now.getTime() + 1);
}

export function analyticsWorkRange(now: Date, period: AnalyticsWorkPeriod, options: DateRangeOptions = {}): { from: Date; to: Date } | null {
  if (!Number.isFinite(now.getTime())) return null;
  if (options.from || options.to) {
    const from = options.from ? turkeyDateStart(options.from) : new Date(0);
    const to = options.to ? turkeyDateEndExclusive(options.to) : currentExclusiveEnd(now);
    return from && to && from < to ? { from, to } : null;
  }
  if (period === "total") return null;

  const today = turkeyDateKey(now);
  const currentMonth = today.slice(0, 7);
  if (!today || !currentMonth) return null;

  if (period === "week") {
    const selectedStart = options.weekStart && isDateKey(options.weekStart) ? options.weekStart : null;
    const weekday = new Date(`${today}T00:00:00.000Z`).getUTCDay();
    const mondayOffset = (weekday + 6) % 7;
    const startKey = selectedStart || shiftDateKey(today, -mondayOffset);
    const endKey = startKey ? shiftDateKey(startKey, 7) : null;
    const from = startKey ? turkeyDateStart(startKey) : null;
    const to = endKey ? turkeyDateStart(endKey) : null;
    return from && to ? { from, to } : null;
  }

  if (period === "3months") {
    const startMonth = shiftMonthKey(currentMonth, -2);
    const from = startMonth ? monthStart(startMonth) : null;
    return from ? { from, to: currentExclusiveEnd(now) } : null;
  }

  if (period === "year") {
    const from = turkeyDateStart(`${today.slice(0, 4)}-01-01`);
    return from ? { from, to: currentExclusiveEnd(now) } : null;
  }

  if (options.month) {
    const from = monthStart(options.month);
    const to = turkeyMonthEndExclusive(options.month);
    return from && to ? { from, to } : null;
  }

  const startMonth = shiftMonthKey(currentMonth, -11);
  const from = startMonth ? monthStart(startMonth) : null;
  return from ? { from, to: currentExclusiveEnd(now) } : null;
}

export function analyticsWorkRangeLabel(period: AnalyticsWorkPeriod): string {
  return period === "week" ? "mevcut hafta" : period === "month" ? "seçilen ay / son 12 ay" : period === "3months" ? "son 3 ay" : period === "year" ? "bu yıl" : "tüm dönem";
}

export function groupPeriodLabel(month: string, week: string): string {
  return week ? `${month} · ${week}` : month;
}
