"use client";
import { useState } from "react";
import { MessageCircle } from "lucide-react";
import { openWhatsApp } from "@/modules/communications/open-whatsapp";
import { usePreferences } from "@/core/preferences/preferences-provider";

// Envoi WhatsApp d'un document financier (reçu, quittance, avis, état de compte) : WhatsApp s'ouvre sur le bon numéro,
// avec le message et le lien du PDF (ou du portail locataire) préremplis. Aucune feuille de partage.
export function ManualWhatsAppButton({ documentId, disabled }: { documentId: string; disabled?: boolean }) {
  const { language } = usePreferences(); const english = language === "EN";
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState<string | null>(null);
  async function open() {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch("/api/communications/whatsapp/manual", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ documentId, withPdf: false }) });
      const payload = await response.json() as { url?: string; message?: string; notice?: string };
      if (!response.ok || !payload.url) { setMessage(english ? "WhatsApp is unavailable: check the number, declaration and service consent." : "WhatsApp est indisponible : vérifiez le numéro, la déclaration et le consentement de service."); return; }
      openWhatsApp(payload.url);
      setMessage(payload.notice ?? "");
    } catch { setMessage(english ? "Temporary error. Try again." : "Erreur temporaire. Réessayez."); }
    finally { setBusy(false); }
  }
  return <span><button className="button button--secondary" disabled={disabled || busy} onClick={open} type="button"><MessageCircle aria-hidden="true" size={15}/>{busy ? (english ? "Opening…" : "Ouverture…") : (english ? "Send on WhatsApp" : "Envoyer sur WhatsApp")}</button>{message ? <small aria-live="polite" role="status">{message}</small> : null}</span>;
}
