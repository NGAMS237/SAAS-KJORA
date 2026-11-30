"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Download, Share, X } from "lucide-react";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
type Mode = "none" | "native" | "ios" | "open-browser";

const DISMISSED_KEY = "kjora-portal-install-dismissed";
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function recentlyDismissed() {
  try { const at = Number(window.localStorage.getItem(DISMISSED_KEY)); return Number.isFinite(at) && at > 0 && Date.now() - at < WEEK_MS; }
  catch { return false; }
}

// Proposition immédiate d'installer l'application (ou de l'ajouter à l'écran d'accueil) à l'ouverture du portail.
// - Android / ordinateur (Chrome, Edge) : bouton « Installer » en un clic.
// - iPhone / iPad (Safari) : Apple n'autorise pas l'installation en un clic, on montre les deux gestes à faire.
// - Navigateur intégré de WhatsApp ou d'un autre réseau : l'installation est impossible, on invite à ouvrir le lien
//   dans Chrome ou Safari.
// Environnement détecté côté navigateur (aucune donnée côté serveur : « none » au rendu serveur).
function detectEnvironment(): Mode {
  if (typeof window === "undefined") return "none";
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (standalone || recentlyDismissed()) return "none";
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  const inApp = /WhatsApp|FBAN|FBAV|Instagram|Line\/|MicroMessenger|; wv\)/i.test(ua) || (ios && !/Safari\//.test(ua));
  if (inApp && (ios || android)) return "open-browser";
  return ios ? "ios" : "none";
}
const subscribeNothing = () => () => undefined;

export function PortalInstallPrompt({ language }: { language: "fr" | "en" }) {
  const en = language === "en";
  const environment = useSyncExternalStore(subscribeNothing, detectEnvironment, () => "none" as Mode);
  const [deferred, setDeferred] = useState<InstallEvent | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const onPrompt = (event: Event) => { event.preventDefault(); setDeferred(event as InstallEvent); };
    const onInstalled = () => { setDeferred(null); setHidden(true); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  }, []);

  const mode: Mode = hidden ? "none" : environment !== "none" ? environment : deferred && !recentlyDismissed() ? "native" : "none";

  function dismiss() {
    try { window.localStorage.setItem(DISMISSED_KEY, String(Date.now())); } catch { /* stockage indisponible : on masque simplement */ }
    setHidden(true);
  }
  async function install() {
    if (!deferred) return;
    await deferred.prompt();
    await deferred.userChoice.catch(() => undefined);
    setDeferred(null); setHidden(true);
  }

  if (mode === "none") return null;
  return <aside aria-label={en ? "Install the app" : "Installer l’application"} className="portal-install" role="region">
    <div className="portal-install__text">
      <strong>{en ? "Keep your space one tap away" : "Gardez votre espace à portée de main"}</strong>
      {mode === "native" ? <span>{en ? "Install the KJORA app on your phone: it opens straight on your tenant space." : "Installez l’application KJORA sur votre téléphone : elle s’ouvre directement sur votre espace locataire."}</span> : null}
      {mode === "ios" ? <span>{en ? "Tap " : "Touchez "}<Share aria-hidden="true" size={15} />{en ? " Share, then “Add to Home Screen”." : " Partager, puis « Sur l’écran d’accueil »."}</span> : null}
      {mode === "open-browser" ? <span>{en ? "To install the app, open this link in Chrome or Safari: tap the ⋮ menu (or Share) then “Open in browser”." : "Pour installer l’application, ouvrez ce lien dans Chrome ou Safari : touchez le menu ⋮ (ou Partager) puis « Ouvrir dans le navigateur »."}</span> : null}
    </div>
    {mode === "native" ? <button className="button button--primary" onClick={install} type="button"><Download aria-hidden="true" size={16} />{en ? "Install" : "Installer"}</button> : null}
    <button aria-label={en ? "Dismiss" : "Fermer"} className="portal-install__close" onClick={dismiss} type="button"><X aria-hidden="true" size={18} /></button>
  </aside>;
}
