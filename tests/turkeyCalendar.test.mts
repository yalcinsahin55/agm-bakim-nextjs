import assert from "node:assert/strict";
import test from "node:test";
import { isDateKey, shiftDateKey, turkeyDateEndExclusive, turkeyDateKey, turkeyDateStart, turkeyMonthEndExclusive } from "../lib/turkeyCalendar.ts";

test("Istanbul date keys follow the local calendar across a UTC weekday boundary", () => {
  assert.equal(turkeyDateKey(new Date("2026-08-30T22:30:00.000Z")), "2026-08-31");
});

test("local day starts and inclusive date endpoints resolve to a half-open interval", () => {
  const from = turkeyDateStart("2026-12-31");
  const to = turkeyDateEndExclusive("2026-12-31");
  assert.equal(from?.toISOString(), "2026-12-30T21:00:00.000Z");
  assert.equal(to?.toISOString(), "2026-12-31T21:00:00.000Z");
  assert.equal(turkeyDateStart("2027-01-01")?.toISOString(), to?.toISOString());
});

test("month end exclusive boundary crosses the year in local time", () => {
  assert.equal(turkeyMonthEndExclusive("2026-12")?.toISOString(), "2026-12-31T21:00:00.000Z");
});

test("date-key validation and date arithmetic reject invalid calendar values", () => {
  assert.equal(isDateKey("2024-02-29"), true);
  assert.equal(isDateKey("2025-02-29"), false);
  assert.equal(shiftDateKey("2026-12-31", 1), "2027-01-01");
  assert.equal(turkeyDateStart("2026-02-30"), null);
});
