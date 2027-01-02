export const TURKEY_TIME_ZONE = "Europe/Istanbul";

const dateKeyPattern = /^(\d{4})-(\d{2})-(\d{2})$/;

function partsFor(date: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TURKEY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
}

function formatDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function isDateKey(value: string | null | undefined): value is string {
  if (!value) return false;
  const match = dateKeyPattern.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return candidate.getUTCFullYear() === year && candidate.getUTCMonth() === month - 1 && candidate.getUTCDate() === day;
}

export function turkeyDateKey(date: Date = new Date()): string {
  if (!Number.isFinite(date.getTime())) return "";
  const values = partsFor(date);
  return `${values.year}-${values.month}-${values.day}`;
}

export function turkeyMonthKey(date: Date = new Date()): string {
  const key = turkeyDateKey(date);
  return key ? key.slice(0, 7) : "";
}

export function shiftDateKey(value: string, days: number): string | null {
  if (!isDateKey(value) || !Number.isInteger(days)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return formatDateKey(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

export function shiftMonthKey(value: string, months: number): string | null {
  if (!/^\d{4}-\d{2}$/.test(value) || !Number.isInteger(months)) return null;
  const [year, month] = value.split("-").map(Number);
  if (month < 1 || month > 12) return null;
  const shifted = new Date(Date.UTC(year, month - 1 + months, 1));
  return `${String(shifted.getUTCFullYear()).padStart(4, "0")}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Convert a local calendar date's midnight in Istanbul into its UTC instant. */
export function turkeyDateStart(value: string): Date | null {
  if (!isDateKey(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const targetAsUtc = Date.UTC(year, month - 1, day);
  let instant = targetAsUtc;

  // Resolve the timezone offset by comparing the desired wall-clock fields with
  // the fields Intl reports for the candidate instant. Iteration also avoids
  // assuming that a timezone's UTC offset is fixed.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const local = partsFor(new Date(instant));
    const representedAsUtc = Date.UTC(
      Number(local.year), Number(local.month) - 1, Number(local.day),
      Number(local.hour), Number(local.minute), Number(local.second),
    );
    const correction = targetAsUtc - representedAsUtc;
    if (correction === 0) return new Date(instant);
    instant += correction;
  }

  return null;
}

/** The exclusive instant at the beginning of the day after an inclusive date key. */
export function turkeyDateEndExclusive(value: string): Date | null {
  const nextKey = shiftDateKey(value, 1);
  return nextKey ? turkeyDateStart(nextKey) : null;
}

/** The exclusive instant at the beginning of the month after a YYYY-MM key. */
export function turkeyMonthEndExclusive(value: string): Date | null {
  const nextMonth = shiftMonthKey(value, 1);
  return nextMonth ? turkeyDateStart(`${nextMonth}-01`) : null;
}
