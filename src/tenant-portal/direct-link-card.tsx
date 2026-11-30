"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, History, Link2, MessageCircle, RefreshCw, ShieldOff } from "lucide-react";
import { Badge, Card } from "@/core/ui/ui";
import { openWhatsApp } from "@/modules/communications/open-whatsapp";
import { usePreferences } from "@/core/preferences/preferences-provider";

type LinkState = { url: string | null; disabled?: boolean; lastOpenedAt?: string | null; openCount?: number; configured?: boolean };
type LinkEvent = { occurredAt: string; outcome: string; device: string | null };

const OUTCOME: Record<string, [string, string, "success" | "warning" | "danger" | "neutral"]> = {
  opened: ["Ouvert", "Opened", "success"],
  disabled: ["Refusé · lien désactivé", "Refused · link disabled", "warning"],
  invalid: ["Refusé · ancien lien", "Refused · old link", "warning"],
  organization_unavailable: ["Refusé · espace indisponible", "Refused · space unavailable", "warning"],
  error: ["Erreur technique", "Technical error", "danger"],
};

/** Message à envoyer : le lien est toujours le lien à jour du locataire. */
export function directLinkMessage(firstName: string, url: string, english: boolean) {
  return english
    ? `Hello ${firstName}, here is your personal KJORA link to see your due notices, receipts and balance, no password needed: ${url} — keep it private. Open it, then follow the offer to install the app on your phone.`
    : `Bonjour ${firstName}, voici votre lien personnel KJORA pour consulter vos avis d’échéance, quittances et votre solde, sans mot de passe : ${url} — gardez-le pour vous. Ouvrez-le puis suivez la proposition pour installer l’application sur votre téléphone.`;
}

export function TenantDirectLinkCard({ tenantId, firstName, whatsappPhone, hasLease }: { tenantId: string; firstName: string; whatsappPhone: string | null; hasLease: boolean }) {
  const { language } = usePreferences();
  const en = language === "EN";
  const t = (fr: string, english: string) => (en ? english : fr);
  const [state, setState] = useState<LinkState | null>(null);
  const [events, setEvents] = useState<LinkEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const locale = en ? "en-GB" : "fr-FR";

  const call = useCallback(async (payload: Record<string, unknown>) => {
    const response = await fetch("/api/tenant-portal", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const result = await response.json().catch(() => ({})) as Record<string, unknown>;
    return { ok: response.ok, result };
  }, []);

  const refreshEvents = useCallback(async () => {
    const { ok, result } = await call({ action: "direct_link_events", tenantId });
    if (ok && Array.isArray(result.events)) setEvents(result.events as LinkEvent[]);
  }, [call, tenantId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { ok, result } = await call({ action: "direct_link_peek", tenantId });
      if (!active || !ok) return;
      setState(result as LinkState);
      if ((result as LinkState).url) void refreshEvents();
    })();
    return () => { active = false; };
  }, [call, refreshEvents, tenantId]);

  async function generate() {
    setBusy(true); setMessage(null);
    const { ok, result } = await call({ action: "direct_link", tenantId });
    setBusy(false);
    if (!ok) { setMessage(result.error === "no_lease" ? t("Ce locataire n’a pas encore de location active.", "This tenant has no active lease yet.") : result.error === "direct_link_unconfigured" ? t("Le lien n’est pas encore configuré sur le serveur.", "The link is not configured on the server yet.") : t("Le lien n’a pas pu être créé.", "The link could not be created.")); return; }
    setState({ ...(result as LinkState), configured: true }); void refreshEvents();
  }
  async function manage(mode: "rotate" | "disable" | "enable") {
    if (mode === "rotate" && !window.confirm(t("Régénérer le lien ? L’ancien lien cessera de fonctionner et le locataire devra recevoir le nouveau.", "Regenerate the link? The old link will stop working and the tenant will need the new one."))) return;
    if (mode === "disable" && !window.confirm(t("Désactiver le lien ? Le locataire ne pourra plus l’utiliser tant que vous ne le réactivez pas.", "Disable the link? The tenant will not be able to use it until you re-enable it."))) return;
    setBusy(true); setMessage(null);
    const { ok, result } = await call({ action: "direct_link_manage", tenantId, mode });
    setBusy(false);
    if (!ok) { setMessage(t("L’action a été refusée.", "The action was refused.")); return; }
    setState((current) => ({ ...(current ?? {}), url: String(result.url), disabled: Boolean(result.disabled), configured: true }));
    setMessage(mode === "rotate" ? t("Nouveau lien créé : envoyez-le au locataire.", "New link created: send it to the tenant.") : mode === "disable" ? t("Lien désactivé.", "Link disabled.") : t("Lien réactivé.", "Link re-enabled."));
  }
  async function copy() {
    if (!state?.url) return;
    try { await navigator.clipboard.writeText(state.url); setMessage(t("Lien copié.", "Link copied.")); }
    catch { setMessage(t("Copie impossible : sélectionnez le lien et copiez-le manuellement.", "Copy failed: select the link and copy it manually.")); }
  }
  function whatsapp() {
    if (!state?.url) return;
    const digits = whatsappPhone ? whatsappPhone.replace(/\D/g, "") : "";
    const text = encodeURIComponent(directLinkMessage(firstName, state.url, en));
    openWhatsApp(digits.length >= 8 ? `https://wa.me/${digits}?text=${text}` : `https://wa.me/?text=${text}`);
  }

  return <Card className="tenant-portal-management" id="lien-direct">
    <div className="section-heading"><div><p className="eyebrow">{t("Accès simple", "Easy access")}</p><h2>{t("Lien direct sans mot de passe", "Password-free direct link")}</h2></div>{state?.url ? <Badge tone={state.disabled ? "warning" : "success"}>{state.disabled ? t("Désactivé", "Disabled") : t("Actif", "Active")}</Badge> : <Link2 size={21} />}</div>
    <p>{t("Un lien personnel et permanent : le locataire clique et arrive directement sur son portail (avis, quittances, solde), puis l’application lui est proposée. Le lien reste le même, vous pouvez le renvoyer à tout moment.", "A personal, permanent link: the tenant taps it and lands directly on their portal (notices, receipts, balance), then the app is offered to them. The link stays the same, so you can resend it any time.")}</p>
    {state === null ? <p className="demo-hint" role="status">{t("Chargement…", "Loading…")}</p> : null}
    {state && state.configured === false ? <p className="form-feedback form-feedback--error">{t("Lien non configuré : la clé secrète du serveur est absente.", "Link not configured: the server secret key is missing.")}</p> : null}
    {state && state.configured !== false && !state.url ? <div className="demo-form-actions"><button className="button button--primary" disabled={busy || !hasLease} onClick={generate} type="button"><Link2 size={16} />{busy ? t("Création…", "Creating…") : t("Générer le lien", "Generate link")}</button>{!hasLease ? <small>{t("Créez d’abord une location pour ce locataire.", "Create a lease for this tenant first.")}</small> : null}</div> : null}
    {state?.url ? <>
      <label className="field"><span>{t("Lien du locataire", "Tenant link")}</span><input onFocus={(event) => event.currentTarget.select()} readOnly value={state.url} /></label>
      <div className="demo-form-actions">
        <button className="button button--primary" disabled={busy || state.disabled} onClick={copy} type="button"><Copy size={16} />{t("Copier le lien", "Copy link")}</button>
        <button className="button button--secondary" disabled={busy || state.disabled} onClick={whatsapp} type="button"><MessageCircle size={16} />{t("Envoyer sur WhatsApp", "Send on WhatsApp")}</button>
        <button className="button button--secondary" disabled={busy} onClick={() => manage("rotate")} type="button"><RefreshCw size={16} />{t("Régénérer", "Regenerate")}</button>
        {state.disabled ? <button className="button button--secondary" disabled={busy} onClick={() => manage("enable")} type="button">{t("Réactiver", "Re-enable")}</button> : <button className="button button--danger" disabled={busy} onClick={() => manage("disable")} type="button"><ShieldOff size={16} />{t("Désactiver", "Disable")}</button>}
      </div>
      <dl className="record-detail-list"><div><dt>{t("Ouvertures réussies", "Successful openings")}</dt><dd>{state.openCount ?? 0}</dd></div><div><dt>{t("Dernière ouverture", "Last opened")}</dt><dd>{state.lastOpenedAt ? new Date(state.lastOpenedAt).toLocaleString(locale) : t("Jamais ouvert", "Never opened")}</dd></div></dl>
      <div className="section-heading"><div><h3>{t("Historique des ouvertures", "Opening history")}</h3></div><button className="button button--secondary" onClick={refreshEvents} type="button"><History size={15} />{t("Actualiser", "Refresh")}</button></div>
      {events.length ? <ul className="demo-list">{events.map((event, index) => { const [fr, english, tone] = OUTCOME[event.outcome] ?? [event.outcome, event.outcome, "neutral" as const]; return <li className="demo-list-row" key={`${event.occurredAt}-${index}`}><div><strong>{new Date(event.occurredAt).toLocaleString(locale)}</strong><span>{event.device ?? "—"}</span></div><Badge tone={tone}>{t(fr, english)}</Badge></li>; })}</ul> : <p className="demo-hint">{t("Aucune ouverture pour le moment.", "No opening yet.")}</p>}
    </> : null}
    {message ? <p className="form-feedback" role="status">{message}</p> : null}
  </Card>;
}
