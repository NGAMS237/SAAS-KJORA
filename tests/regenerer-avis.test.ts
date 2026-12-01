import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const sql = readFileSync(new URL("../supabase/migrations/20261201120000_regenerer_avis_echeance.sql", import.meta.url), "utf8");
const route = readFileSync(new URL("../src/app/api/financial-documents/route.ts", import.meta.url), "utf8");
const views = readFileSync(new URL("../src/modules/documents/views.tsx", import.meta.url), "utf8");

test("la fonction de régénération exige un utilisateur connecté avec le droit d'envoi, et rien pour anon", () => {
  assert.match(sql, /function public\.regenerate_due_notice\(target_document_id uuid, target_reason text default null\)/);
  assert.match(sql, /security definer\s+set search_path = ''/);
  assert.match(sql, /private\.has_capability\(old_doc\.organization_id, 'receipt\.share'\)/);
  assert.match(sql, /revoke all on function public\.regenerate_due_notice\(uuid, text\) from public, anon;/);
  assert.match(sql, /grant execute on function public\.regenerate_due_notice\(uuid, text\) to authenticated;/);
});

test("l'ancien avis est invalidé (jamais modifié ni supprimé) et le nouveau le remplace", () => {
  assert.match(sql, /set_config\('kjora\.document_maintenance', 'invalidate', true\)/);
  assert.match(sql, /supersedes_document_id/);
  assert.match(sql, /'due_notice:' \|\| old_doc\.due_id::text \|\| ':r' \|\| revision::text/);
  assert.doesNotMatch(sql, /delete from public\.financial_documents/i);
  assert.doesNotMatch(sql, /queue_automatic_delivery/, "aucun e-mail automatique");
});

test("l'API et le bouton sont branchés", () => {
  assert.match(route, /input\.action === "regenerate_due_notice"/);
  assert.match(route, /rpc\("regenerate_due_notice"/);
  assert.match(views, /action: "regenerate_due_notice"/);
  assert.match(views, /document\.type === "due_notice" && document\.status !== "invalidated"/);
});
