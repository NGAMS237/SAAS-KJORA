import type { GenerateDueMode } from "@/modules/tenancy/model";

// Phrase lisible de la règle de génération d'une location (utilisée dans les fiches).
export function generationRuleLabel(mode: GenerateDueMode, monthEndDays: number, daysBefore: number) {
  if (mode === "before_due") return `${daysBefore} jour${daysBefore > 1 ? "s" : ""} avant la date limite`;
  if (monthEndDays === 0) return "le dernier jour du mois précédant l’échéance";
  return `${monthEndDays} jour${monthEndDays > 1 ? "s" : ""} avant la fin du mois précédant l’échéance`;
}
