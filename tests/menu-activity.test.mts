import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeTrackedMenuPath } from "../lib/menuActivity.ts";

test("tracked menu routes map to safe labels and strip query strings", () => {
  assert.deepEqual(normalizeTrackedMenuPath("/kayitlar?search=secret"), {
    path: "/kayitlar",
    label: "Bakım Kayıtları",
  });
});

test("dynamic route identifiers are not persisted", () => {
  assert.deepEqual(normalizeTrackedMenuPath("/motorlar/engine-123"), {
    path: "/motorlar",
    label: "Motorlar",
  });
});

test("unknown and malformed routes are rejected", () => {
  assert.equal(normalizeTrackedMenuPath("/login"), null);
  assert.equal(normalizeTrackedMenuPath("//external.example/path"), null);
  assert.equal(normalizeTrackedMenuPath(4), null);
});
