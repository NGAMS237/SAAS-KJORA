"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CalendarClock, Zap } from "lucide-react";
import { Card } from "@/core/ui/ui";
import { GENERATE_MONTH_END_DAYS_OPTIONS, type GenerateDueMode } from "@/modules/tenancy/model";
import { nextPeriodPreview } from "@/modules/tenancy/next-period";
import { generationRuleLabel } from "@/modules/tenancy/generation-rule";

const d = (value: string) => `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`;

const ERRORS: Record<string, string> = {
  forbidden: "Vous n’avez pas le droit de modifier cette location.",
  lease_not_active: "Cette location n’est plus active.",
  invalid_generation_timing: "Ce réglage n’est pas valide.",
  migration_missing: "La base de données n’est pas encore à jour : exécutez le script SQL « echeances-fin-de-mois » dans Supabase.",
  server_error: "L’opération a échoué. Réessayez.",
};

// Réglage de la date de génération des échéances d'une location + génération manuelle de la prochaine.
export function GenerationTimingCard({ leaseId, canManage, active, mode, monthEndDays, daysBefore, dueDay, nextPeriodStart, totalXaf, compact = false }: {
  leaseId: string; canManage: boolean; active: boolean; mode: GenerateDueMode; monthEndDays: number; daysBefore: number;
  dueDay: number; nextPeriodStart: string | null; totalXaf: number; compact?: boolean;
}) {
  const router = useRouter();
  const [draftMode, setDraftMode] = useState<GenerateDueMode>(mode);
  const [draftDays, setDraftDays] = useState(monthEndDays);
  const [busy, setBusy] = useState<"save" | "generate" | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const dirty = draftMode !== mode || (draftMode === "month_end" && draftDays !== monthEndDays);
  const preview = nextPeriodStart
    ? nextPeriodPreview({ nextPeriodStart, dueDay, generateDueDaysBefore: daysBefore, totalXaf, generateDueMode: draftMode, generateMonthEndDays: draftDays })
    : null;

  async function call(action: "set_generation_timing" | "generate_next_due", kind: "save" | "generate") {
    setBusy(kind); setMessage(null);
    try {
      const response = await fetch("/api/tenancy", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, leaseId, mode: draftMode, monthEndDays: draftDays }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; generated?: number; lastReference?: string | null };
      if (!response.ok) { setMessage({ tone: "error", text: ERRORS[body.error ?? ""] ?? "L’opération a échoué. Réessayez." }); return; }
      if (kind === "save") setMessage({ tone: "ok", text: "Réglage enregistré. Il s’applique aux prochaines échéances ; celles déjà générées ne changent pas." });
      else setMessage({ tone: "ok", text: body.generated ? `Échéance générée${body.lastReference ? ` (${body.lastReference})` : ""}. Son avis est prêt dans Documents.` : "Aucune nouvelle échéance à générer : la location se termine avant la prochaine période." });
      router.refresh();
    } finally { setBusy(null); }
  }

  return (
    <Card>
      <div className="section-heading"><div><p className="eyebrow">Échéances</p><h2>Génération des échéances</h2></div><CalendarClock aria-hidden="true" size={22} /></div>
      <p className="field-help">Actuellement : {generationRuleLabel(mode, monthEndDays, daysBefore)}. Par défaut, KJORA prépare l’échéance du mois suivant 4 jours avant la fin du mois.</p>
      {canManage && active ? (
        <div className="generation-timing">
          <div className="stamp-mode" role="radiogroup" aria-label="Règle de génération">
            <button aria-checked={draftMode === "month_end"} className={draftMode === "month_end" ? "is-active" : ""} onClick={() => setDraftMode("month_end")} role="radio" type="button">Avant la fin du mois</button>
            <button aria-checked={draftMode === "before_due"} className={draftMode === "before_due" ? "is-active" : ""} onClick={() => setDraftMode("before_due")} role="radio" type="button">Avant la date limite (J-{daysBefore})</button>
          </div>
          {draftMode === "month_end" ? (
            <label className="field"><span>Nombre de jours avant la fin du mois</span>
              <select onChange={(event) => setDraftDays(Number(event.target.value))} value={draftDays}>
                {GENERATE_MONTH_END_DAYS_OPTIONS.map((days) => <option key={days} value={days}>{days === 0 ? "Le dernier jour du mois" : `${days} jour${days > 1 ? "s" : ""} avant`}</option>)}
              </select>
              <small>Exemple : 4 jours avant la fin de novembre, l’échéance de décembre est générée le 26 novembre.</small>
            </label>
          ) : <p className="field-help">L’échéance est générée {daysBefore} jour{daysBefore > 1 ? "s" : ""} avant sa date limite (réglage du bail).</p>}
          {preview ? <p className="field-help">Prochaine échéance : période du {d(preview.periodStart)} au {d(preview.periodEnd)}, à payer le {d(preview.dueDate)} — générée le <strong>{d(preview.noticeDate)}</strong>.</p> : null}
          <div className="demo-form-actions">
            <button className="button button--primary" disabled={!dirty || busy !== null} onClick={() => call("set_generation_timing", "save")} type="button">{busy === "save" ? "Enregistrement…" : "Enregistrer le réglage"}</button>
            <button className="button button--secondary" disabled={busy !== null} onClick={() => call("generate_next_due", "generate")} type="button"><Zap aria-hidden="true" size={16} /> {busy === "generate" ? "Génération…" : "Générer l’échéance maintenant"}</button>
          </div>
          {!compact ? <p className="field-help">« Générer maintenant » crée tout de suite la prochaine échéance (et son avis) sans attendre la date prévue.</p> : null}
        </div>
      ) : preview ? <p className="field-help">Prochaine échéance générée le <strong>{d(preview.noticeDate)}</strong>.</p> : null}
      {message ? <p className={`form-feedback${message.tone === "error" ? " form-feedback--error" : ""}`} role={message.tone === "error" ? "alert" : "status"}>{message.text}</p> : null}
    </Card>
  );
}
