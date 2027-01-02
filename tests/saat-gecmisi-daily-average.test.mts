import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import path from "node:path";
import { calculateDailyAverage } from "../app/saat-gecmisi/_lib/dailyAverage.ts";

const root = process.cwd();

test("daily average keeps an ordinary observed value unchanged", () => {
  assert.deepEqual(calculateDailyAverage(24, 2 * 86_400_000), {
    observed: 12,
    displayed: 12,
  });
});

test("daily average retains the 24-hour display cap and exposes an over-limit observation", () => {
  assert.deepEqual(calculateDailyAverage(30, 86_400_000), {
    observed: 30,
    displayed: 24,
  });
});

test("history summary warns on over-limit observations and shows first/last reading context", async () => {
  const page = await readFile(path.join(root, "app/saat-gecmisi/page.tsx"), "utf8");
  const panel = await readFile(path.join(root, "app/saat-gecmisi/_components/HistorySummaryPanel.tsx"), "utf8");

  assert.match(page, /observedAvgPerDay=\{dailyAverage\.observed\}/);
  assert.match(page, /firstReading=\{firstHistory\}/);
  assert.match(page, /lastReading=\{lastHistory\}/);
  assert.match(panel, /observedAvgPerDay > 24/);
  assert.match(panel, /Anomali uyarısı/);
  assert.match(panel, /24 sa\/gün ile sınırlandırılmıştır/);
  assert.match(panel, /İlk kayıt:/);
  assert.match(panel, /Son kayıt:/);
});
