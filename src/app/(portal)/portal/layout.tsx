import type { Metadata } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PortalShell } from "@/tenant-portal/portal-shell";
import { getPortalNotifications, loadPortalContext } from "@/tenant-portal/server";
import { PinLockProvider } from "@/core/security/pin-lock-provider";
import { PortalInstallPrompt } from "@/tenant-portal/install-prompt";
import { PORTAL_DIRECT_LINK_COOKIE } from "@/tenant-portal/direct-link-token";

export const dynamic = "force-dynamic";
// manifest: null — le portail a son propre manifeste (icône de l'écran d'accueil → lien personnel du locataire).
export const metadata: Metadata = { manifest: null, robots: { index: false, follow: false, nocache: true } };

export default async function TenantPortalLayout({ children }: { children: ReactNode }) {
  const context = await loadPortalContext();
  if (!context?.activeAccess) {
    // REVENUE-LAUNCH-01 v3 — Organization suspendue/archivée : message dédié,
    // jamais confondu avec un accès révoqué.
    redirect(context && context.unavailableOrganizations.length > 0
      ? "/portal/connexion?reason=organization-unavailable"
      : "/portal/connexion?reason=portal-access-required");
  }
  const notifications = await getPortalNotifications(context.activeAccess.accessId);
  const directLinkToken = (await cookies()).get(PORTAL_DIRECT_LINK_COOKIE)?.value;
  const manifestHref = directLinkToken && /^[0-9a-f]{32}\.[A-Za-z0-9_-]{43}$/.test(directLinkToken)
    ? `/portal/manifest.webmanifest?t=${directLinkToken}` : "/portal/manifest.webmanifest";
  return <PinLockProvider scope="portal" userId={context.userId}>
    <link href={manifestHref} rel="manifest" />
    <PortalInstallPrompt language={context.activeAccess.preferredLanguage} />
    <PortalShell
      accessId={context.activeAccess.accessId}
      accesses={context.accesses}
      language={context.activeAccess.preferredLanguage}
      organizationName={context.activeAccess.organizationName}
      notifications={notifications}
      userId={context.userId}
    >{children}</PortalShell>
  </PinLockProvider>;
}
