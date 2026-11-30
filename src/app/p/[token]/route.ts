import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseRouteHandlerClient } from "@/lib/supabase/route-handler";
import { getPublicRequestOrigin } from "@/core/routing/public-origin";
import { createServiceRoleClient } from "@/modules/communications/server";
import { ACTIVE_PORTAL_ACCESS_COOKIE } from "@/tenant-portal/server";
import {
  describeDevice, parseLinkDocumentId, parsePortalLinkToken, portalLinkSecret, PORTAL_DIRECT_LINK_COOKIE, verifyPortalLinkToken,
} from "@/tenant-portal/direct-link-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type OpenState = {
  ok: boolean; reason?: string; generation?: number; status?: "invited" | "active" | "revoked";
  userId?: string | null; userEmail?: string | null; userIsMember?: boolean; technicalEmail?: string;
};

// Lien direct du locataire : /p/<jeton>. Ouvre une vraie session portail (sans mot de passe) puis envoie
// le locataire sur son portail. Chaque ouverture, réussie ou refusée, est consignée dans l'historique.
export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const origin = getPublicRequestOrigin(request);
  const device = describeDevice(request.headers.get("user-agent"));
  const documentId = parseLinkDocumentId(request.nextUrl.searchParams.get("d"));
  const refuse = (reason: string) => {
    const response = NextResponse.redirect(new URL(`/portal/connexion?reason=${reason}`, origin));
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  };

  const secret = portalLinkSecret(process.env);
  const admin = createServiceRoleClient();
  const parsed = parsePortalLinkToken(token);
  if (!secret || !admin) return refuse("direct-link-unavailable");
  if (!parsed) return refuse("direct-link-invalid");

  const { data: raw, error } = await admin.rpc("portal_direct_link_open", { target_access_id: parsed.accessId });
  if (error) return refuse("direct-link-unavailable");
  const state = (raw ?? { ok: false, reason: "unknown" }) as OpenState;
  const log = (outcome: string) => admin.rpc("portal_direct_link_log", { target_access_id: parsed.accessId, target_outcome: outcome, target_device: device });

  if (state.reason === "unknown" || !state.generation) return refuse("direct-link-invalid");
  // Un jeton qui ne correspond pas à la génération courante (lien régénéré) est refusé comme périmé.
  if (!state.generation || !verifyPortalLinkToken(secret, token, state.generation)) {
    await log("invalid");
    return refuse("direct-link-invalid");
  }
  if (!state.ok) {
    await log(state.reason === "organization_unavailable" ? "organization_unavailable" : "disabled");
    return refuse(state.reason === "organization_unavailable" ? "organization-unavailable" : "direct-link-disabled");
  }

  // Identité du portail : compte technique dédié (jamais l'adresse réelle d'un membre de l'équipe).
  let userId = state.userId ?? null;
  let email = state.userEmail ?? null;
  if (userId && state.userIsMember) { await log("error"); return refuse("direct-link-unavailable"); }
  if (!userId) {
    email = state.technicalEmail ?? null;
    if (!email) { await log("error"); return refuse("direct-link-unavailable"); }
    const created = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { portal_direct_link: true } });
    userId = created.data.user?.id ?? null;
    if (!userId) {
      const existing = await admin.rpc("portal_direct_link_find_user", { target_access_id: parsed.accessId });
      userId = typeof existing.data === "string" ? existing.data : null;
    }
    if (!userId) { await log("error"); return refuse("direct-link-unavailable"); }
    const bound = await admin.rpc("portal_direct_link_bind", { target_access_id: parsed.accessId, target_user_id: userId });
    if (bound.error) { await log("error"); return refuse("direct-link-unavailable"); }
  } else {
    await admin.rpc("portal_direct_link_bind", { target_access_id: parsed.accessId, target_user_id: userId });
  }
  if (!email) { await log("error"); return refuse("direct-link-unavailable"); }

  const { supabase, applyAuthState } = createSupabaseRouteHandlerClient(request);
  // Navigateur déjà connecté avec un autre compte (ex. le propriétaire qui teste le lien) : on ne remplace pas
  // silencieusement sa session.
  const current = await supabase.auth.getClaims();
  const currentUser = typeof current.data?.claims?.sub === "string" ? current.data.claims.sub : null;
  if (currentUser && currentUser !== userId) {
    // Le propriétaire (ou un autre locataire) peut choisir explicitement de se déconnecter pour ouvrir ce lien.
    if (request.nextUrl.searchParams.get("switch") !== "1") return applyAuthState(refuse(`direct-link-signed-in&t=${encodeURIComponent(token)}${documentId ? `&d=${documentId}` : ""}`));
    await supabase.auth.signOut({ scope: "local" });
  }

  const generated = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const hashedToken = generated.data?.properties?.hashed_token;
  if (generated.error || !hashedToken) { await log("error"); return applyAuthState(refuse("direct-link-unavailable")); }
  const verified = await supabase.auth.verifyOtp({ token_hash: hashedToken, type: "email" });
  if (verified.error || !verified.data.session) { await log("error"); return applyAuthState(refuse("direct-link-unavailable")); }

  const started = await supabase.rpc("start_tenant_portal_session");
  if (started.error || Number(started.data) < 1) { await log("error"); return applyAuthState(refuse("direct-link-unavailable")); }
  await log("opened");

  // Lien d'un document : le PDF s'ouvre directement (l'accès au document est vérifié par la base avec la session du locataire).
  const response = NextResponse.redirect(new URL(documentId ? `/api/tenant-portal/documents/${documentId}/download` : "/portal", origin));
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  const secure = process.env.NODE_ENV === "production";
  response.cookies.set(ACTIVE_PORTAL_ACCESS_COOKIE, parsed.accessId, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: 30 * 24 * 60 * 60 });
  // Mémorise le lien pour que l'application installée sur l'écran d'accueil s'ouvre directement sur le portail.
  response.cookies.set(PORTAL_DIRECT_LINK_COOKIE, token, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: 365 * 24 * 60 * 60 });
  return applyAuthState(response);
}
