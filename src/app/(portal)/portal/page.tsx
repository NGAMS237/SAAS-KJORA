import { notFound } from "next/navigation";
import { getPortalDues, getPortalHome, getPortalPayments, loadPortalContext } from "@/tenant-portal/server";
import { todayInDouala } from "@/tenant-portal/balance";
import { PortalHomeView, selectedLease } from "@/tenant-portal/views";

export default async function PortalHomePage({ searchParams }: { searchParams: Promise<{ lease?: string }> }) {
  const [context, query] = await Promise.all([loadPortalContext(), searchParams]);
  if (!context?.activeAccess) notFound();
  const home = await getPortalHome(context.activeAccess.accessId);
  const lease = selectedLease(home, query.lease);
  // Le solde et le détail de l'accueil viennent des échéances réelles de la location affichée (même source que « Mes loyers »).
  const [dues, payments] = lease ? await Promise.all([
    getPortalDues(context.activeAccess.accessId, lease.id).catch(() => []),
    getPortalPayments(context.activeAccess.accessId, lease.id).catch(() => []),
  ]) : [[], []];
  return <PortalHomeView dues={dues} home={home} language={context.activeAccess.preferredLanguage} payments={payments} requestedLease={query.lease} today={todayInDouala()} />;
}
