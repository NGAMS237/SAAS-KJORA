import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("relevé de compte : plus récent d'abord par défaut, tri réversible, solde courant inchangé", () => {
  const src = readFileSync(new URL("../src/modules/finance/views.tsx", import.meta.url), "utf8");
  assert.match(src, /useState<"desc" \| "asc">\("desc"\)/);
  assert.match(src, /order === "desc" \? \[\.\.\.filtered\]\.reverse\(\) : filtered/);
  assert.match(src, /financial\.ledger\.slice\(-limit\)\.reverse\(\)/);
  assert.match(src, /Du plus récent au plus ancien[\s\S]*Du plus ancien au plus récent/);
});

test("solde dû : mention des échéances déjà générées mais à venir", () => {
  const src = readFileSync(new URL("../src/modules/finance/views.tsx", import.meta.url), "utf8");
  assert.match(src, /ledgerBalanceXaf - financial\.amountDueXaf/);
  assert.match(src, /à venir/);
});
