import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as status from "../lib/status.ts";
import * as forecastMath from "../lib/forecastMath.ts";

const source = readFileSync(new URL("../lib/maintenanceForecast.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const exportsObject: Record<string, unknown> = {};
const moduleObject = { exports: exportsObject };
vm.runInNewContext(compiled, {
  exports: exportsObject,
  module: moduleObject,
  require: (specifier: string) => {
    if (specifier === "@/lib/status") return status;
    if (specifier === "@/lib/forecastMath") return forecastMath;
    throw new Error(`Unexpected import in test: ${specifier}`);
  },
});
const forecast = moduleObject.exports as {
  buildMaintenanceForecastRows: (...args: any[]) => any[];
  estimatedMaintenanceDateKey: (...args: any[]) => string | null;
};

function buildRows(forecastDailyHours?: number) {
  const engine = {
    _id: "engine-1",
    name: "AGM 1",
    hours: 0,
    load_kw: 0,
    ...(forecastDailyHours === undefined ? {} : { forecast_daily_hours: forecastDailyHours }),
    updated_at: new Date("2026-01-01T00:00:00.000Z"),
    history: [],
  };
  const type = {
    _id: "oil",
    key: "oil",
    label: "Yağ",
    default_period_hours: 100,
    engine_states: {},
  };
  return forecast.buildMaintenanceForecastRows([engine], [type], { now: new Date("2026-01-01T00:00:00.000Z") });
}

test("legacy engine without a setting keeps the historic 24h/day forecast", () => {
  const rows = buildRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].forecast_daily_hours, 24);
  assert.equal(rows[0].estimated_date, "2026-01-06");
});

test("engine configured for 8h/day forecasts 100 remaining hours in 13 calendar days", () => {
  const rows = buildRows(8);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].forecast_daily_hours, 8);
  assert.equal(rows[0].estimated_date, "2026-01-14");
});

test("zero hours/day explicitly disables calendar dates without dividing by zero", () => {
  assert.deepEqual(buildRows(0), []);
  assert.equal(forecast.estimatedMaintenanceDateKey(100, new Date("2026-01-01T00:00:00.000Z"), 0), null);
});
