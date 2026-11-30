import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  buildPortalLinkToken, describeDevice, parsePortalLinkToken, portalLinkSecret, portalLinkUrl, verifyPortalLinkToken,
} from "../src/tenant-portal/direct-link-token.ts";
import { rentDeliveryEmail } from "../src/modules/communications/emails.ts";
import type { FinancialDocumentRecord } from "../src/modules/documents/model.ts";

const ACCESS = "b8972805-c336-4fad-a835-a837949b6547";
const SECRET = portalLinkSecret({ PORTAL_LINK_SECRET: "un-secret-de-test-assez-long" })!;

test("jeton du lien : stable, vérifiable, lié à l'accès et à la génération", () => {
  const token = buildPortalLinkToken(SECRET, ACCESS, 1);
  assert.match(token, /^[0-9a-f]{32}\.[A-Za-z0-9_-]{43}$/);
  assert.equal(buildPortalLinkToken(SECRET, ACCESS, 1), token, "le lien reste le même tant qu'il n'est pas régénéré");
  assert.equal(parsePortalLinkToken(token)?.accessId, ACCESS);
  assert.equal(verifyPortalLinkToken(SECRET, token, 1), true);
});

test("régénérer le lien (génération + 1) invalide l'ancien jeton", () => {
  const old = buildPortalLinkToken(SECRET, ACCESS, 1);
  const fresh = buildPortalLinkToken(SECRET, ACCESS, 2);
  assert.notEqual(old, fresh);
  assert.equal(verifyPortalLinkToken(SECRET, old, 2), false);
  assert.equal(verifyPortalLinkToken(SECRET, fresh, 2), true);
});

test("jeton falsifié, mauvais secret ou autre accès : refusé", () => {
  const token = buildPortalLinkToken(SECRET, ACCESS, 1);
  const other = buildPortalLinkToken(SECRET, "00000000-0000-0000-0000-0000000000a1", 1);
  const forged = `${other.split(".")[0]}.${token.split(".")[1]}`;
  assert.equal(verifyPortalLinkToken(SECRET, forged, 1), false);
  assert.equal(verifyPortalLinkToken("un-autre-secret-assez-long!", token, 1), false);
  for (const bad of ["", "abc", "x.y", `${token}0`, token.replace(".", ""), `${token.slice(0, -1)}!`]) {
    assert.equal(parsePortalLinkToken(bad), null);
    assert.equal(verifyPortalLinkToken(SECRET, bad, 1), false);
  }
  assert.throws(() => buildPortalLinkToken(SECRET, "pas-un-uuid", 1));
  assert.throws(() => buildPortalLinkToken(SECRET, ACCESS, 0));
});

test("secret : PORTAL_LINK_SECRET sinon dérivé de la clé de service, jamais la clé brute", () => {
  assert.equal(portalLinkSecret({}), null);
  assert.equal(portalLinkSecret({ PORTAL_LINK_SECRET: "court" }), null);
  const derived = portalLinkSecret({ SUPABASE_SECRET_KEY: "sb_secret_abc123" })!;
  assert.ok(derived && !derived.includes("sb_secret_abc123"));
  assert.equal(portalLinkSecret({ SUPABASE_SECRET_KEY: "sb_secret_abc123" }), derived);
  assert.equal(portalLinkUrl("https://kjorapp.com/", "tok"), "https://kjorapp.com/p/tok");
});

test("appareil lisible pour l'historique, sans identifiant", () => {
  assert.equal(describeDevice("Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36"), "Android · Chrome");
  assert.equal(describeDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1"), "iPhone / iPad · Safari");
  assert.equal(describeDevice("Mozilla/5.0 (Linux; Android 13) WhatsApp/2.24"), "Android · WhatsApp");
  assert.equal(describeDevice(null), "Appareil inconnu · navigateur");
});

const doc = {
  id: "d", organizationId: "o", tenantId: "t", leaseId: "l", dueId: null, paymentId: null, type: "due_notice", reference: "AVI-1",
  status: "ready", language: "fr", issuedOn: "2026-11-26", periodStart: "2026-12-01", periodEnd: "2026-12-31", templateVersion: "v1",
  storagePath: null, createdBy: null, createdAt: "2026-11-26", invalidatedAt: null, invalidationReason: null, tenantEmail: null, lastDelivery: null,
  snapshot: { tenant_name: "Awa", organization_name: "Agence", due_date: "2026-12-01", period_start: "2026-12-01", period_end: "2026-12-31", expected_xaf: 27000, remaining_xaf: 27000 },
} as unknown as FinancialDocumentRecord;

test("e-mail : le lien à jour est ajouté au locataire, jamais à la copie propriétaire", () => {
  const url = `https://kjorapp.com/p/${buildPortalLinkToken(SECRET, ACCESS, 3)}`;
  const tenant = rentDeliveryEmail(doc, { templateKey: "due_notice", ownerCopy: false, portalUrl: url });
  assert.ok(tenant.text.includes(url) && tenant.html.includes(url));
  const owner = rentDeliveryEmail(doc, { templateKey: "due_notice", ownerCopy: true, portalUrl: url });
  assert.ok(!owner.text.includes(url) && !owner.html.includes(url));
  const none = rentDeliveryEmail(doc, { templateKey: "due_notice", ownerCopy: false });
  assert.ok(!none.html.includes("/p/"));
  const insecure = rentDeliveryEmail(doc, { templateKey: "due_notice", ownerCopy: false, portalUrl: "http://evil.test/p/x" });
  assert.ok(!insecure.html.includes("evil.test"));
});

test("migration du lien direct : pas de jeton stocké, fonctions serveur réservées, historique conservé", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261201090000_portal_lien_direct.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql, /token\s+text|raw_token/i);
  for (const name of ["portal_direct_link_open", "portal_direct_link_find_user", "portal_direct_link_bind", "portal_direct_link_log", "portal_direct_link_for_tenant"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon, authenticated;`));
    assert.match(sql, new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to service_role;`));
  }
  for (const name of ["ensure_tenant_portal_direct_link", "manage_tenant_portal_direct_link", "get_tenant_portal_direct_link_state", "list_tenant_portal_direct_link_events"]) {
    assert.match(sql, new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated;`));
  }
  assert.match(sql, /tenant_portal_direct_link_events/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /m\.revoked_at is null/, "un membre de l'équipe ne peut jamais être connecté par le lien");
});

test("page du lien : session portail, historique, refus si un autre compte est connecté", () => {
  const route = readFileSync(new URL("../src/app/p/[token]/route.ts", import.meta.url), "utf8");
  assert.match(route, /verifyPortalLinkToken/);
  assert.match(route, /start_tenant_portal_session/);
  assert.match(route, /direct-link-signed-in/);
  assert.match(route, /portal_direct_link_log/);
  assert.match(route, /Referrer-Policy/);
});
