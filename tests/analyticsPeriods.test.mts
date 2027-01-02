import assert from "node:assert/strict";
import test from "node:test";
import { analyticsWorkRange, groupPeriodLabel } from "../lib/analyticsPeriods.ts";

test("weekly analytics range is bounded to the Istanbul Monday-Sunday week with an exclusive next Monday", () => {
  const range = analyticsWorkRange(new Date("2026-09-02T12:00:00.000Z"), "week");
  assert.ok(range);
  assert.equal(range.from.toISOString(), "2026-08-30T21:00:00.000Z");
  assert.equal(range.to.toISOString(), "2026-09-06T21:00:00.000Z");
});

test("Monday between 00:00 and 03:00 Istanbul is assigned to the new local week", () => {
  const now = new Date("2026-08-30T22:30:00.000Z"); // Monday 01:30 in Istanbul; Sunday in UTC.
  const range = analyticsWorkRange(now, "week");
  assert.ok(range);
  assert.equal(range.from.toISOString(), "2026-08-30T21:00:00.000Z");
  assert.equal(range.to.toISOString(), "2026-09-06T21:00:00.000Z");
});

test("monthly analytics range covers the last twelve local months through now", () => {
  const now = new Date("2026-09-02T12:00:00.000Z");
  const range = analyticsWorkRange(now, "month");
  assert.ok(range);
  assert.equal(range.from.toISOString(), "2025-09-30T21:00:00.000Z");
  assert.equal(range.to.toISOString(), "2026-09-02T12:00:00.001Z");
});

test("selected month is a local calendar month represented by a half-open interval", () => {
  const range = analyticsWorkRange(new Date("2026-09-02T12:00:00.000Z"), "month", { month: "2026-08" });
  assert.ok(range);
  assert.equal(range.from.toISOString(), "2026-07-31T21:00:00.000Z");
  assert.equal(range.to.toISOString(), "2026-08-31T21:00:00.000Z");
});

test("selected week and inclusive custom date endpoints use Istanbul midnight boundaries", () => {
  const week = analyticsWorkRange(new Date("2026-09-02T12:00:00.000Z"), "week", { weekStart: "2026-08-17" });
  assert.ok(week);
  assert.equal(week.from.toISOString(), "2026-08-16T21:00:00.000Z");
  assert.equal(week.to.toISOString(), "2026-08-23T21:00:00.000Z");

  const custom = analyticsWorkRange(new Date("2026-09-02T12:00:00.000Z"), "total", { from: "2026-08-01", to: "2026-08-05" });
  assert.ok(custom);
  assert.equal(custom.from.toISOString(), "2026-07-31T21:00:00.000Z");
  assert.equal(custom.to.toISOString(), "2026-08-05T21:00:00.000Z");
});

test("local year and month transitions are resolved from the Istanbul calendar", () => {
  const justAfterLocalNewYear = new Date("2026-12-31T22:00:00.000Z"); // 2027-01-01 01:00 in Istanbul.
  const year = analyticsWorkRange(justAfterLocalNewYear, "year");
  assert.ok(year);
  assert.equal(year.from.toISOString(), "2026-12-31T21:00:00.000Z");
  assert.equal(year.to.toISOString(), "2026-12-31T22:00:00.001Z");

  const selectedJanuary = analyticsWorkRange(justAfterLocalNewYear, "month", { month: "2027-01" });
  assert.ok(selectedJanuary);
  assert.equal(selectedJanuary.from.toISOString(), "2026-12-31T21:00:00.000Z");
  assert.equal(selectedJanuary.to.toISOString(), "2027-01-31T21:00:00.000Z");
});

test("total analytics range has no date restriction", () => {
  assert.equal(analyticsWorkRange(new Date("2026-09-02T12:00:00.000Z"), "total"), null);
  assert.equal(groupPeriodLabel("2026-09", "2026-W36"), "2026-09 · 2026-W36");
});

test("technician report periods use their own Istanbul calendar ranges", () => {
  const now = new Date("2026-09-21T12:00:00.000Z");
  const month = analyticsWorkRange(now, "month");
  const threeMonths = analyticsWorkRange(now, "3months");
  const year = analyticsWorkRange(now, "year");
  assert.equal(month?.from.toISOString(), "2025-09-30T21:00:00.000Z");
  assert.equal(threeMonths?.from.toISOString(), "2026-06-30T21:00:00.000Z");
  assert.equal(year?.from.toISOString(), "2025-12-31T21:00:00.000Z");
});
