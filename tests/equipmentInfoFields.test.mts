import assert from "node:assert/strict";
import test from "node:test";
import { emptyForm, FIELDS } from "../app/motor-bilgi/_lib/types.ts";

test("Alternatör Tipi motor bilgi kartı formunda yer alır ve boş başlar", () => {
  assert.ok(FIELDS.some(([key, label]) => key === "alternator_tipi" && label === "Alternatör Tipi"));
  assert.equal(emptyForm().alternator_tipi, "");
});
