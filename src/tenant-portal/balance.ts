import type { PortalDue } from "./model";

export type PortalBalance = {
  /** Reste dû aujourd'hui : échéances dont la date limite est atteinte, moins crédits et paiements. */
  dueNowXaf: number;
  /** Échéances déjà générées mais pas encore arrivées à date. */
  upcomingXaf: number;
  upcomingDate: string | null;
  /** Échéances encore à payer (reste > 0), de la plus ancienne à la plus récente. */
  open: PortalDue[];
  overdueCount: number;
};

/** Date du jour au Cameroun (AAAA-MM-JJ), indépendante du fuseau du serveur. */
export function todayInDouala(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Douala", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function summarizePortalBalance(dues: readonly PortalDue[], today: string): PortalBalance {
  const open = dues.filter((due) => due.remainingXaf > 0).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.periodStart.localeCompare(b.periodStart));
  const dueNow = open.filter((due) => due.dueDate <= today);
  const upcoming = open.filter((due) => due.dueDate > today);
  return {
    dueNowXaf: dueNow.reduce((sum, due) => sum + due.remainingXaf, 0),
    upcomingXaf: upcoming.reduce((sum, due) => sum + due.remainingXaf, 0),
    upcomingDate: upcoming[0]?.dueDate ?? null,
    open,
    overdueCount: dueNow.length,
  };
}
