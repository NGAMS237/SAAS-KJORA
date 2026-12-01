import assert from "node:assert/strict";
import test from "node:test";
import { buildPortalLinkToken, parseLinkDocumentId, portalLinkUrl } from "../src/tenant-portal/direct-link-token.ts";
import { parseWaMe, whatsappAppUrl, whatsappWebUrl } from "../src/modules/communications/open-whatsapp.ts";
import { buildManualWhatsAppMessage, buildWhatsAppUrl } from "../src/modules/communications/manual-whatsapp.ts";

const ACCESS = "8a1017fa-632b-493f-91e2-c8e9998f407e";
const DOC = "28da3e60-7a4c-4ea6-a972-ad9334af4e24";

test("le lien direct peut cibler un document, seulement avec un UUID valide", () => {
  const token = buildPortalLinkToken("secret-de-test-assez-long", ACCESS, 1);
  assert.equal(portalLinkUrl("https://kjorapp.com/", token, DOC), `https://kjorapp.com/p/${token}?d=${DOC}`);
  assert.equal(portalLinkUrl("https://kjorapp.com", token), `https://kjorapp.com/p/${token}`);
  assert.equal(portalLinkUrl("https://kjorapp.com", token, "../../etc"), `https://kjorapp.com/p/${token}`);
  assert.equal(parseLinkDocumentId(DOC.toUpperCase()), DOC);
  assert.equal(parseLinkDocumentId("x"), null);
  assert.equal(parseLinkDocumentId(null), null);
});

test("le message WhatsApp d'un document contient le lien du PDF", () => {
  const context = { phoneE164: "+237655597790", displayName: "TEST Prototype", civility: null, amountXaf: 30000, dueDate: "2026-12-05", language: "fr" as const, documentType: "due_notice" as const, periodStart: null, periodEnd: null };
  const link = `https://kjorapp.com/p/abc?d=${DOC}`;
  assert.match(buildManualWhatsAppMessage(context, link, { pdfLink: true }), new RegExp(`Ouvrez le PDF en un clic : ${link.replace(/[.?]/g, "\\$&")}`));
  assert.match(buildManualWhatsAppMessage(context, link), /portail locataire KJORA sécurisé/);
});

test("adresse WhatsApp pour l'application de bureau et WhatsApp Web", () => {
  const url = buildWhatsAppUrl("+237655597790", "Bonjour & merci : https://kjorapp.com/p/x?d=1");
  assert.ok(url);
  const parts = parseWaMe(url);
  assert.deepEqual(parts, { phone: "237655597790", text: "Bonjour & merci : https://kjorapp.com/p/x?d=1" });
  assert.equal(whatsappAppUrl(parts!), `whatsapp://send?phone=237655597790&text=${encodeURIComponent(parts!.text)}`);
  assert.equal(whatsappWebUrl(parts!), `https://web.whatsapp.com/send?phone=237655597790&text=${encodeURIComponent(parts!.text)}`);
  assert.equal(parseWaMe("https://evil.test/237655597790?text=x"), null);
  assert.equal(parseWaMe("javascript:alert(1)"), null);
});
