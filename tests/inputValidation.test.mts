import assert from "node:assert/strict";
import test from "node:test";
import { isNonNegativeFiniteNumber, isValidDateOnly } from "../lib/inputValidation.ts";

test("date-only validation accepts real calendar days and rejects normalized dates", () => {
  assert.equal(isValidDateOnly("2026-12-26"), true);
  assert.equal(isValidDateOnly("2024-02-29"), true);
  assert.equal(isValidDateOnly("2026-02-29"), false);
  assert.equal(isValidDateOnly("2026-13-01"), false);
  assert.equal(isValidDateOnly("2026-2-01"), false);
  assert.equal(isValidDateOnly(null), false);
});

test("non-negative finite numeric validation rejects negative and non-numeric values", () => {
  assert.equal(isNonNegativeFiniteNumber(0), true);
  assert.equal(isNonNegativeFiniteNumber(12.5), true);
  assert.equal(isNonNegativeFiniteNumber(-0.1), false);
  assert.equal(isNonNegativeFiniteNumber(Number.NaN), false);
  assert.equal(isNonNegativeFiniteNumber(Number.POSITIVE_INFINITY), false);
  assert.equal(isNonNegativeFiniteNumber("12"), false);
});
