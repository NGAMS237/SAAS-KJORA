// Ouverture de WhatsApp avec le numéro et le message préremplis.
// Téléphone / tablette : la page elle-même va vers le lien wa.me, que le système remet à l'application
// (un nouvel onglet ouvert par script ne lance pas l'application, surtout sur iPhone).
// Ordinateur : on lance d'abord l'application WhatsApp installée (whatsapp://) ; si rien ne se passe en 2 secondes,
// on ouvre WhatsApp Web avec le même message.
export function isTouchDevice(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(pointer: coarse)").matches === true || ((navigator.maxTouchPoints ?? 0) > 0 && /android|iphone|ipad|ipod/i.test(navigator.userAgent));
}

/** Découpe une adresse wa.me en numéro (chiffres) et texte ; null si ce n'est pas une adresse wa.me. */
export function parseWaMe(url: string): { phone: string; text: string } | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.hostname !== "wa.me") return null;
    return { phone: parsed.pathname.replace(/\D/g, ""), text: parsed.searchParams.get("text") ?? "" };
  } catch { return null; }
}

export const whatsappAppUrl = ({ phone, text }: { phone: string; text: string }) => `whatsapp://send?${phone ? `phone=${phone}&` : ""}text=${encodeURIComponent(text)}`;
export const whatsappWebUrl = ({ phone, text }: { phone: string; text: string }) => `https://web.whatsapp.com/send?${phone ? `phone=${phone}&` : ""}text=${encodeURIComponent(text)}`;

export function openWhatsApp(url: string): void {
  if (isTouchDevice()) { window.location.assign(url); return; }
  const parts = parseWaMe(url);
  if (!parts) { window.open(url, "_blank", "noopener,noreferrer"); return; }
  let left = false;
  const markLeft = () => { left = true; };
  window.addEventListener("blur", markLeft, { once: true });
  document.addEventListener("visibilitychange", markLeft, { once: true });
  window.location.href = whatsappAppUrl(parts);
  window.setTimeout(() => {
    window.removeEventListener("blur", markLeft);
    document.removeEventListener("visibilitychange", markLeft);
    if (!left) window.open(whatsappWebUrl(parts), "_blank", "noopener,noreferrer");
  }, 2000);
}
