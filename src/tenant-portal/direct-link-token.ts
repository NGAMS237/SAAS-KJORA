// Lien direct vers le portail locataire : jeton « sans état ».
// Le jeton n'est jamais enregistré : il se recalcule à partir de l'identifiant d'accès et du numéro de
// génération (HMAC-SHA256 avec un secret serveur). Régénérer le lien incrémente la génération en base
// et invalide donc immédiatement l'ancien jeton. Module pur (testable sans serveur).
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/;

export const PORTAL_DIRECT_LINK_COOKIE = "kjora-portal-direct-link";

/** Secret du lien : PORTAL_LINK_SECRET si défini, sinon dérivé de la clé de service Supabase (jamais exposée). */
export function portalLinkSecret(env: Record<string, string | undefined>): string | null {
  const explicit = env.PORTAL_LINK_SECRET?.trim();
  if (explicit && explicit.length >= 16) return explicit;
  const base = (env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
  if (!base) return null;
  return createHash("sha256").update(`kjora-portal-direct-link:v1:${base}`).digest("hex");
}

function mac(secret: string, accessId: string, generation: number) {
  return createHmac("sha256", secret).update(`portal-direct-link:v1:${accessId.toLowerCase()}:${generation}`).digest("base64url");
}

export function buildPortalLinkToken(secret: string, accessId: string, generation: number): string {
  if (!UUID.test(accessId) || !Number.isInteger(generation) || generation < 1) throw new Error("invalid_portal_link_input");
  return `${accessId.replace(/-/g, "").toLowerCase()}.${mac(secret, accessId, generation)}`;
}

export function parsePortalLinkToken(token: string): { accessId: string; mac: string } | null {
  const match = TOKEN.exec(token);
  if (!match) return null;
  const hex = match[1].toLowerCase();
  return { accessId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`, mac: match[2] };
}

export function verifyPortalLinkToken(secret: string, token: string, generation: number): boolean {
  const parsed = parsePortalLinkToken(token);
  if (!parsed || !Number.isInteger(generation) || generation < 1) return false;
  const expected = Buffer.from(mac(secret, parsed.accessId, generation));
  const received = Buffer.from(parsed.mac);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

const DOCUMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Identifiant de document accepté dans le lien (`?d=`) : un UUID, sinon rien. */
export function parseLinkDocumentId(value: string | null | undefined): string | null {
  return value && DOCUMENT_ID.test(value) ? value.toLowerCase() : null;
}

/** Lien direct du locataire ; avec `documentId`, un clic ouvre directement le PDF de ce document. */
export function portalLinkUrl(origin: string, token: string, documentId?: string | null): string {
  const base = `${origin.replace(/\/+$/, "")}/p/${token}`;
  const document = parseLinkDocumentId(documentId);
  return document ? `${base}?d=${document}` : base;
}

/** Appareil lisible pour l'historique (« Android · Chrome ») : aucun identifiant, aucune adresse IP. */
export function describeDevice(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  const system = /iPhone|iPad|iPod/i.test(ua) ? "iPhone / iPad" : /Android/i.test(ua) ? "Android"
    : /Windows/i.test(ua) ? "Windows" : /Macintosh|Mac OS X/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "Appareil inconnu";
  const browser = /WhatsApp/i.test(ua) ? "WhatsApp" : /Edg\//i.test(ua) ? "Edge" : /OPR\/|Opera/i.test(ua) ? "Opera"
    : /SamsungBrowser/i.test(ua) ? "Samsung Internet" : /CriOS|Chrome\//i.test(ua) ? "Chrome"
      : /FxiOS|Firefox\//i.test(ua) ? "Firefox" : /Safari\//i.test(ua) ? "Safari" : "navigateur";
  return `${system} · ${browser}`;
}
