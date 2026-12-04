import { isSameOrigin } from "@/core/security/same-origin";
import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { buildManualWhatsAppMessage, buildWhatsAppUrl, normalizeManualWhatsAppContext } from "@/modules/communications/manual-whatsapp";
import { UUID_PATTERN } from "@/modules/properties/model";
import { getPublicRequestOrigin } from "@/core/routing/public-origin";
import { buildPortalLinkToken, portalLinkSecret, portalLinkUrl } from "@/tenant-portal/direct-link-token";

export const dynamic = "force-dynamic";
const privateResponse = (body: unknown, init?: ResponseInit) => NextResponse.json(body, { ...init, headers: { ...init?.headers, "Cache-Control": "private, no-store" } });

export async function POST(request: Request) {
  if (!isSameOrigin(request, { requireOrigin: true })) return privateResponse({ error: "forbidden" }, { status: 403 });
  const body = await request.json().catch(() => null) as { documentId?: unknown; withPdf?: unknown } | null;
  if (!body || typeof body.documentId !== "string" || !UUID_PATTERN.test(body.documentId)) return privateResponse({ error: "invalid_document" }, { status: 400 });
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("prepare_manual_whatsapp_handoff", { target_document_id: body.documentId });
  if (error) {
    const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 409;
    return privateResponse({ error: error.message === "whatsapp_not_available" ? "whatsapp_not_available" : "handoff_unavailable" }, { status });
  }
  const context = normalizeManualWhatsAppContext(data);
  if (!context) return privateResponse({ error: "handoff_unavailable" }, { status: 409 });
  // Reçus et quittances : page « Mes reçus » du portail ; avis et états de compte : page « Mes loyers ».
  const portalPath = context.documentType === "payment_receipt" || context.documentType === "rent_receipt" ? "/portal/recus/" : "/portal/loyers/";
  let portalUrl = `${getPublicRequestOrigin(request)}${portalPath}`;
  let pdfLink = false;
  // Si le locataire a un lien direct actif, on envoie CE lien (à jour) : un clic suffit, sans mot de passe.
  const secret = portalLinkSecret(process.env);
  if (secret) {
    const direct = await supabase.rpc("get_document_direct_link_data", { target_document_id: body.documentId });
    const link = direct.data as { accessId?: string; generation?: number } | null;
    if (!direct.error && link?.accessId && Number.isInteger(link.generation)) { portalUrl = portalLinkUrl(getPublicRequestOrigin(request), buildPortalLinkToken(secret, link.accessId, Number(link.generation)), body.documentId); pdfLink = true; }
  }
  const message = buildManualWhatsAppMessage(context, portalUrl, { withPdf: body.withPdf === true, pdfLink });
  const url = buildWhatsAppUrl(context.phoneE164, message);
  if (!url) return privateResponse({ error: "handoff_unavailable" }, { status: 409 });
  return privateResponse({ url, message, notice: context.language === "en" ? "WhatsApp was opened. KJORA cannot confirm that the message was sent." : "WhatsApp a été ouvert. KJORA ne peut pas confirmer que le message a été envoyé." });
}
