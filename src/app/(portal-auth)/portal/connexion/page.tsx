import Link from "next/link";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/core/auth/safe-next-path";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PortalLoginForm } from "@/tenant-portal/login-form";

export default async function PortalLoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reason?: string; lang?: string; t?: string; d?: string }> }) {
  const params = await searchParams;
  const language = params.lang === "en" ? "en" : "fr";
  const t = (fr: string, en: string) => language === "en" ? en : fr;
  const nextPath = safeNextPath(params.next, undefined).startsWith("/portal") ? safeNextPath(params.next) : "/portal/auth/complete";
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  const signedIn = !error && Boolean(data?.claims?.sub);
  // Connecté mais sans accès portail actif (/portal/auth/complete nous a renvoyé ici) : on ne redirige
  // surtout pas de nouveau vers /portal/auth/complete, sous peine de boucle infinie. On explique et on propose
  // de changer de compte.
  if (signedIn && params.reason === "portal-access-required") {
    return <main className="auth-page"><section className="auth-panel"><Link className="wordmark wordmark--auth" href="/">Kjora<span>.</span></Link>
      <p className="eyebrow">{t("Espace locataire sécurisé", "Secure tenant space")}</p>
      <h1>{t("Aucun accès locataire pour ce compte.", "No tenant access for this account.")}</h1>
      <p className="form-feedback form-feedback--error" role="alert">{t("Vous êtes connecté, mais cet accès portail n’est pas actif ou n’est plus autorisé. Reconnectez-vous avec l’adresse e-mail invitée par votre bailleur.", "You are signed in, but this portal access is not active or is no longer authorized. Sign in again with the email address your landlord invited.")}</p>
      <div className="demo-form-actions"><form action="/auth/signout?scope=portal" method="post"><button className="button button--primary" type="submit">{t("Changer de compte", "Switch account")}</button></form><Link className="button button--secondary" href="/app">{t("Aller à mon espace propriétaire", "Go to my owner space")}</Link></div>
    </section></main>;
  }
  // Lien direct refusé : message clair, jamais de redirection (même si un autre compte est connecté).
  if (params.reason?.startsWith("direct-link-")) {
    const message = params.reason === "direct-link-disabled"
      ? t("Ce lien n’est plus actif. Demandez un nouveau lien à votre bailleur.", "This link is no longer active. Ask your landlord for a new link.")
      : params.reason === "direct-link-signed-in"
        ? t("Un autre compte KJORA est déjà connecté sur cet appareil. Utilisez le bouton ci-dessous pour vous déconnecter et ouvrir l’espace locataire.", "Another KJORA account is already signed in on this device. Use the button below to sign out and open the tenant space.")
        : params.reason === "direct-link-unavailable"
          ? t("Le service est momentanément indisponible. Réessayez dans quelques instants en cliquant à nouveau sur le lien.", "The service is temporarily unavailable. Try again in a moment by clicking the link again.")
          : t("Ce lien n’est plus valide : il a peut-être été remplacé par un nouveau. Demandez le lien à jour à votre bailleur.", "This link is no longer valid: it may have been replaced by a new one. Ask your landlord for the current link.");
    return <main className="auth-page"><section className="auth-panel"><Link className="wordmark wordmark--auth" href="/">Kjora<span>.</span></Link>
      <p className="eyebrow">{t("Espace locataire sécurisé", "Secure tenant space")}</p>
      <h1>{t("Impossible d’ouvrir votre espace.", "Unable to open your space.")}</h1>
      <p className="form-feedback form-feedback--error" role="alert">{message}</p>
      {params.reason === "direct-link-signed-in" && params.t && /^[0-9a-f]{32}\.[A-Za-z0-9_-]{20,100}$/.test(params.t)
        ? <div className="demo-form-actions"><a className="button button--primary" href={`/p/${params.t}?switch=1${params.d && /^[0-9a-f-]{36}$/i.test(params.d) ? `&d=${params.d}` : ""}`}>{t("Me déconnecter et ouvrir l’espace locataire", "Sign out and open the tenant space")}</a></div> : null}
    </section></main>;
  }
  if (signedIn) redirect(nextPath);
  return <main className="auth-page"><section className="auth-panel"><Link className="wordmark wordmark--auth" href="/">Kjora<span>.</span></Link><p className="eyebrow">{t("Espace locataire sécurisé", "Secure tenant space")}</p><h1>{t("Accédez à votre location.", "Access your lease.")}</h1><p className="auth-intro">{t("Votre accès reste actif. Pour votre sécurité, KJORA peut parfois vous demander de vous reconnecter.", "Your access remains active. For security, KJORA may occasionally ask you to sign in again.")}</p>{params.reason ? <p className="form-feedback form-feedback--error" role="alert">{params.reason === "portal-access-required" ? t("Cet accès portail n’est pas actif ou n’est plus autorisé.", "This portal access is not active or is no longer authorized.") : params.reason === "organization-unavailable" ? t("L’espace de votre bailleur est temporairement indisponible. Vos informations sont conservées ; contactez directement votre bailleur pour toute demande.", "Your landlord’s space is temporarily unavailable. Your information is kept; contact your landlord directly for any request.") : t("La session portail doit être vérifiée à nouveau avec votre email.", "The portal session must be verified again with your email.")}</p> : null}<PortalLoginForm language={language} nextPath={nextPath} /><p className="auth-footnote">{t("Une connexion réussie ne crée aucun Membership interne et ne donne accès qu’aux locations explicitement autorisées.", "A successful sign-in creates no internal Membership and only grants access to explicitly authorized leases.")}</p></section></main>;
}
