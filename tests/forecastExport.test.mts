import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadForecastExport() {
  const source = readFileSync(new URL("../lib/forecastExport.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const annualRows = [
    { engine_id: "e1", engine: "AGM-1", type_key: "oil", type: "Yağ", estimated_date: "2027-01-05", estimated_date_label: "5.01.2027", forecast_year: 2027, category: "target_year", status: "normal" },
    { engine_id: "e1", engine: "AGM-1", type_key: "filter", type: "Filtre", estimated_date: "2026-12-02", estimated_date_label: "2.12.2026", forecast_year: 2026, category: "overdue", status: "gecikmis" },
  ];
  const captured: { options?: Record<string, unknown>; summaryTargetYear?: number } = {};
  const summary = {
    current_date: "2026-12-03", current_year: 2026, target_year: null, horizon_end: null,
    total: 0, overdue_count: 0, scheduled_count: 0, before_target_year_count: 0,
    target_year_count: 0, grouped_by_period: [], assumptions: { daily_engine_hours: 24, formula: "kalan_motor_saati / 24 = yaklaşık gün" },
  };
  const collections = {
    enginesCollection: () => ({ find: () => ({ toArray: async () => [] }) }),
    maintenanceTypesCollection: () => ({ find: () => ({ toArray: async () => [] }) }),
  };
  const maintenanceForecast = {
    buildMaintenanceForecastRows: (_engines: unknown, _types: unknown, options: Record<string, unknown>) => {
      captured.options = options;
      return annualRows;
    },
    summarizeMaintenanceForecast: (_rows: unknown, targetYear?: number) => {
      captured.summaryTargetYear = targetYear;
      return summary;
    },
    turkeyDateKey: (date = new Date()) => {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit",
      }).formatToParts(date);
      const values = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
      return `${values.year}-${values.month}-${values.day}`;
    },
    validForecastYear: (value: unknown) => {
      const parsed = Number(value);
      return Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100 ? parsed : undefined;
    },
    validMaintenancePeriodHours: () => undefined,
  };
  const exportsObject: Record<string, unknown> = {};
  const moduleObject = { exports: exportsObject };
  vm.runInNewContext(compiled, {
    exports: exportsObject,
    module: moduleObject,
    require: (specifier: string) => {
      if (specifier === "@/lib/dbCollections") return collections;
      if (specifier === "@/lib/maintenanceForecast") return maintenanceForecast;
      throw new Error(`Unexpected import in test: ${specifier}`);
    },
  });
  return { exports: moduleObject.exports as Record<string, (...args: any[]) => any>, annualRows, captured };
}

function row(date: string, engine: string, category: string = "current_plan") {
  return {
    engine_id: engine, engine, type_key: "oil", type: "Yağ", current_hours: 100,
    last_maintenance_hours: 0, period_hours: 200, remaining_hours: 100, overdue_hours: 0,
    status: "normal", status_label: "Normal", estimated_date: date,
    estimated_date_label: date, forecast_year: Number(date.slice(0, 4)), category,
  };
}

function dateAfter(date: string, days: number): string {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

test("upcoming horizons include both Turkey-date boundaries, exclude overdue/past/future rows, and sort by estimated date", () => {
  const { exports } = loadForecastExport();
  const filter = exports.filterUpcomingForecastRows;
  const now = new Date("2026-12-02T22:30:00.000Z");
  const today = "2026-12-03";
  for (const days of [30, 60, 90] as const) {
    const horizonEnd = dateAfter(today, days);
    const rows = [
      row(horizonEnd, "end-boundary"),
      row(dateAfter(today, days + 1), "after-boundary"),
      row(today, "today"),
      row("2026-12-02", "past"),
      row(today, "overdue", "overdue"),
      row(dateAfter(today, Math.floor(days / 2)), "middle"),
    ];
    const result = filter(rows, days, now);
    assert.deepEqual(result.map((item: { engine: string }) => item.engine), ["today", "middle", "end-boundary"]);
  }
});

test("upcoming day validation accepts only 30, 60, or 90", () => {
  const { exports } = loadForecastExport();
  const valid = exports.validUpcomingDays;
  assert.equal(valid("30"), 30);
  assert.equal(valid("60"), 60);
  assert.equal(valid("90"), 90);
  assert.equal(valid("45"), undefined);
  assert.equal(valid(""), undefined);
});

test("omitting upcoming_days preserves annual target-year rows and backlog behavior", async () => {
  const { exports, annualRows, captured } = loadForecastExport();
  const context = await exports.buildForecastExportContext({}, new URLSearchParams("target_year=2027"));
  assert.equal(captured.options?.targetYear, 2027);
  assert.equal(captured.summaryTargetYear, 2027);
  assert.equal(context.rows.length, annualRows.length);
  assert.equal(context.targetYear, 2027);
  assert.equal(context.upcomingDays, undefined);
  assert.equal(context.rows[0].estimated_date, "2027-01-05");
  assert.equal(context.rows[1].category, "overdue");
});
