import assert from "node:assert/strict";
import test from "node:test";
import { engineUpdateSchema, forecastDailyHoursSchema, getEngineDeletionBlocker } from "../lib/engineMutation.ts";

test("motor düzenleme şeması kısmi geçerli güncellemeyi kabul eder", () => {
  assert.deepEqual(engineUpdateSchema.parse({ hours: 1234.5 }), { hours: 1234.5 });
  assert.deepEqual(engineUpdateSchema.parse({ name: "Ana Motor", load_kw: 240 }), { name: "Ana Motor", load_kw: 240 });
});

test("motor düzenleme şeması boş, geçersiz ve fazladan alanları reddeder", () => {
  assert.equal(engineUpdateSchema.safeParse({}).success, false);
  assert.equal(engineUpdateSchema.safeParse({ name: "  " }).success, false);
  assert.equal(engineUpdateSchema.safeParse({ hours: -1 }).success, false);
  assert.equal(engineUpdateSchema.safeParse({ load_kw: Number.NaN }).success, false);
  assert.equal(engineUpdateSchema.safeParse({ name: "A", arbitrary: true }).success, false);
});

test("günlük tahmin saati create/update için isteğe bağlı ve 0–24 aralığında doğrulanır", () => {
  for (const hours of [0, 8, 24]) {
    assert.equal(forecastDailyHoursSchema.safeParse(hours).success, true);
    assert.equal(engineUpdateSchema.safeParse({ forecast_daily_hours: hours }).success, true);
  }
  for (const invalid of [-0.1, 24.1, Number.NaN, Number.POSITIVE_INFINITY, "8", null]) {
    assert.equal(forecastDailyHoursSchema.safeParse(invalid).success, false);
    assert.equal(engineUpdateSchema.safeParse({ forecast_daily_hours: invalid }).success, false);
  }
  assert.equal(engineUpdateSchema.safeParse({ hours: 100 }).success, true);
});

test("geçmiş kaydı bulunan motorun silinmesini bakım geçmişini korumak için engeller", () => {
  assert.equal(getEngineDeletionBlocker({ maintenanceRecords: 0, oilAnalyses: 0, pressureReadings: 0 }), null);
  assert.match(getEngineDeletionBlocker({ maintenanceRecords: 2, oilAnalyses: 0, pressureReadings: 0 }) ?? "", /bakım kaydı/);
  assert.match(getEngineDeletionBlocker({ maintenanceRecords: 0, oilAnalyses: 1, pressureReadings: 0 }) ?? "", /yağ analizi/);
  assert.match(getEngineDeletionBlocker({ maintenanceRecords: 0, oilAnalyses: 0, pressureReadings: 3 }) ?? "", /basınç ölçümü/);
});
