import { UUID_PATTERN, type UnitType } from "../properties/model.ts";

export const TENANT_LANGUAGES = ["fr", "en"] as const;
export const IDENTITY_DOCUMENT_TYPES = ["cni", "passport", "other"] as const;
export const LEASE_STATUSES = ["draft", "active", "ended"] as const;
export const BILLING_FREQUENCIES = ["monthly", "quarterly", "semiannual", "annual"] as const;
export const PRORATION_MODES = ["none", "calendar_days"] as const;
export const DUE_NOTICE_DAYS = [1, 2, 3, 4, 5, 7, 10] as const;
export const GLOBAL_OVERDUE_REMINDER_DAYS = 10;

export type TenantLanguage = (typeof TENANT_LANGUAGES)[number];
export type IdentityDocumentType = (typeof IDENTITY_DOCUMENT_TYPES)[number];
export type LeaseStatus = (typeof LEASE_STATUSES)[number];
export type BillingFrequency = (typeof BILLING_FREQUENCIES)[number];
export type ProrationMode = (typeof PRORATION_MODES)[number];

export const TENANT_CIVILITIES = ["M.", "Mme"] as const;
export type TenantCivility = (typeof TENANT_CIVILITIES)[number];

export type TenantInput = {
  fullName: string;
  // CONTRATS-UX-PILOTE-01 — civilité/prénom(s)/nom(s) facultatifs et
  // SÉPARÉS de fullName : purement additifs, ils ne remplacent jamais
  // fullName (qui reste le seul champ affiché partout et utilisé par le
  // contrat généré). NULL pour tout locataire créé avant ce lot — aucun
  // affichage historique n'est modifié par leur seule présence dans le
  // modèle.
  civility: TenantCivility | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  preferredLanguage: TenantLanguage | null;
  profession: string | null;
  identityDocumentType: IdentityDocumentType | null;
  identityDocumentNumber: string | null;
  identityDocumentExpiresOn: string | null;
  internalNotes: string | null;
};

// CONTRATS-UX-PILOTE-01 — civility/firstName/lastName restent hors de
// TenantSummary : list_tenant_profiles() (liste des locataires) n'a jamais
// été modifiée pour les renvoyer (fullName suffit à cet écran), par
// prudence — voir le rapport du lot. Ils sont disponibles sur TenantDetail
// (lecture directe de la table, formulaire d'édition).
export type TenantSummary = Omit<TenantInput, "civility" | "firstName" | "lastName" | "identityDocumentType" | "identityDocumentNumber" | "identityDocumentExpiresOn" | "internalNotes"> & {
  id: string;
  currentLease: LeaseSummary | null;
};

export type TenantDetail = TenantInput & {
  id: string;
  leases: LeaseSummary[];
};

export type GenerateDueMode = "month_end" | "before_due";
export const GENERATE_MONTH_END_DAYS_DEFAULT = 4;
export const GENERATE_MONTH_END_DAYS_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 10, 15] as const;

export type LeaseInput = {
  tenantId: string;
  propertyId: string;
  unitId: string;
  startDate: string;
  endDate: string | null;
  baseRentXaf: number;
  recurringChargesXaf: number;
  securityDepositXaf: number;
  initialPrepaymentAmountXaf: number;
  billingFrequency: BillingFrequency;
  dueDay: number;
  generateDueDaysBefore: number;
  entryProrationMode: ProrationMode;
  exitProrationMode: ProrationMode;
  entryProrationOverrideXaf: number | null;
  entryProrationOverrideReason: string | null;
  exitProrationOverrideXaf: number | null;
  exitProrationOverrideReason: string | null;
  // AFRICA-CONTRACTS-PERFORMANCE-01 — AXE B : texte libre optionnel qui
  // alimente la clause « Modalités de paiement » d'un contrat généré. Non
  // renseigné (null), cette clause est omise du contrat plutôt que
  // fabriquée — jamais de valeur par défaut inventée ici.
  paymentTerms: string | null;
};

export type LeaseSummary = LeaseInput & {
  // Règle de génération des échéances : « N jours avant la fin du mois » (défaut 4) ou « N jours avant la date limite ».
  generateDueMode: GenerateDueMode;
  generateMonthEndDays: number;
  id: string;
  status: LeaseStatus;
  endedOn: string | null;
  endReason: string | null;
  periodicTotalXaf: number;
  prepaidFullPeriods: number;
  prepaymentRemainderXaf: number;
  overdueReminderDaysAfter: number;
  tenantName: string;
  propertyName: string;
  unitLabel: string;
};

export type LeaseOptionUnit = {
  id: string;
  propertyId: string;
  propertyName: string;
  label: string;
  type: UnitType;
  occupied: boolean;
  referenceRentXaf: number | null;
};

export type LeaseOptions = {
  tenants: Array<{ id: string; fullName: string }>;
  units: LeaseOptionUnit[];
};

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

function text(value: unknown, max: number) {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized && normalized.length <= max ? normalized : null;
}

function optionalText(value: unknown, max: number) {
  if (value === null || value === undefined || value === "") return null;
  return text(value, max);
}

function optionalDate(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

function integer(value: unknown, min: number, max: number) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

function amount(value: unknown) {
  return integer(value, 0, Number.MAX_SAFE_INTEGER);
}

export function parseTenantInput(input: Record<string, unknown>): ValidationResult<TenantInput> {
  const fullName = text(input.fullName, 160);
  const phone = optionalText(input.phone, 32);
  const email = optionalText(input.email, 320)?.toLowerCase() ?? null;
  if (!fullName || fullName.length < 2) return { ok: false, error: "invalid_tenant_name" };
  if (!phone && !email) return { ok: false, error: "tenant_contact_required" };
  if (phone && phone.length < 6) return { ok: false, error: "invalid_tenant_phone" };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "invalid_tenant_email" };

  const preferredLanguage = input.preferredLanguage === "" || input.preferredLanguage == null
    ? null
    : input.preferredLanguage;
  if (preferredLanguage !== null && !(TENANT_LANGUAGES as readonly unknown[]).includes(preferredLanguage)) {
    return { ok: false, error: "invalid_tenant_language" };
  }
  const identityDocumentType = input.identityDocumentType === "" || input.identityDocumentType == null
    ? null
    : input.identityDocumentType;
  if (identityDocumentType !== null && !(IDENTITY_DOCUMENT_TYPES as readonly unknown[]).includes(identityDocumentType)) {
    return { ok: false, error: "invalid_identity_type" };
  }
  const identityDocumentNumber = optionalText(input.identityDocumentNumber, 80);
  if ((identityDocumentType === null) !== (identityDocumentNumber === null)) {
    return { ok: false, error: "identity_pair_required" };
  }
  const identityDocumentExpiresOn = optionalDate(input.identityDocumentExpiresOn);
  if (identityDocumentExpiresOn === undefined) return { ok: false, error: "invalid_identity_expiry" };

  // CONTRATS-UX-PILOTE-01 — civilité facultative et indépendante ; prénom et
  // nom séparés vont toujours ensemble (comme le type/numéro de pièce
  // d'identité) pour éviter une donnée à moitié structurée.
  const civility = input.civility === "" || input.civility == null ? null : input.civility;
  if (civility !== null && !(TENANT_CIVILITIES as readonly unknown[]).includes(civility)) {
    return { ok: false, error: "invalid_tenant_civility" };
  }
  const firstName = optionalText(input.firstName, 80);
  const lastName = optionalText(input.lastName, 80);
  if ((firstName === null) !== (lastName === null)) return { ok: false, error: "tenant_name_pair_required" };

  return {
    ok: true,
    value: {
      fullName,
      civility: civility as TenantCivility | null,
      firstName,
      lastName,
      phone,
      email,
      preferredLanguage: preferredLanguage as TenantLanguage | null,
      profession: optionalText(input.profession, 120),
      identityDocumentType: identityDocumentType as IdentityDocumentType | null,
      identityDocumentNumber,
      identityDocumentExpiresOn,
      internalNotes: optionalText(input.internalNotes, 4000),
    },
  };
}

export function parseLeaseInput(input: Record<string, unknown>): ValidationResult<LeaseInput> {
  const tenantId = typeof input.tenantId === "string" ? input.tenantId : "";
  const propertyId = typeof input.propertyId === "string" ? input.propertyId : "";
  const unitId = typeof input.unitId === "string" ? input.unitId : "";
  if (![tenantId, propertyId, unitId].every((value) => UUID_PATTERN.test(value))) {
    return { ok: false, error: "invalid_lease_relationship" };
  }
  const startDate = optionalDate(input.startDate);
  const endDate = optionalDate(input.endDate);
  if (!startDate || startDate === undefined || endDate === undefined) return { ok: false, error: "invalid_lease_dates" };
  if (endDate && endDate < startDate) return { ok: false, error: "invalid_lease_dates" };
  const baseRentXaf = amount(input.baseRentXaf);
  const recurringChargesXaf = amount(input.recurringChargesXaf);
  const securityDepositXaf = amount(input.securityDepositXaf);
  const initialPrepaymentAmountXaf = amount(input.initialPrepaymentAmountXaf);
  if (!baseRentXaf || recurringChargesXaf === null || securityDepositXaf === null || initialPrepaymentAmountXaf === null) {
    return { ok: false, error: "invalid_lease_amount" };
  }
  if (!(BILLING_FREQUENCIES as readonly unknown[]).includes(input.billingFrequency)) {
    return { ok: false, error: "invalid_billing_frequency" };
  }
  if (!(PRORATION_MODES as readonly unknown[]).includes(input.entryProrationMode)
    || !(PRORATION_MODES as readonly unknown[]).includes(input.exitProrationMode)) {
    return { ok: false, error: "invalid_proration_mode" };
  }
  const dueDay = integer(input.dueDay, 1, 28);
  const generateDueDaysBefore = integer(input.generateDueDaysBefore, 1, 10);
  if (dueDay === null || generateDueDaysBefore === null
    || !(DUE_NOTICE_DAYS as readonly number[]).includes(generateDueDaysBefore)) {
    return { ok: false, error: "invalid_due_schedule" };
  }
  const entryProrationOverrideXaf = input.entryProrationOverrideXaf === "" || input.entryProrationOverrideXaf == null
    ? null : amount(input.entryProrationOverrideXaf);
  const exitProrationOverrideXaf = input.exitProrationOverrideXaf === "" || input.exitProrationOverrideXaf == null
    ? null : amount(input.exitProrationOverrideXaf);
  if (entryProrationOverrideXaf === null && input.entryProrationOverrideXaf !== "" && input.entryProrationOverrideXaf != null) {
    return { ok: false, error: "invalid_proration_override" };
  }
  if (exitProrationOverrideXaf === null && input.exitProrationOverrideXaf !== "" && input.exitProrationOverrideXaf != null) {
    return { ok: false, error: "invalid_proration_override" };
  }
  const entryProrationOverrideReason = optionalText(input.entryProrationOverrideReason, 500);
  const exitProrationOverrideReason = optionalText(input.exitProrationOverrideReason, 500);
  if ((entryProrationOverrideXaf === null) !== (entryProrationOverrideReason === null)
    || (exitProrationOverrideXaf === null) !== (exitProrationOverrideReason === null)) {
    return { ok: false, error: "proration_override_reason_required" };
  }
  // AFRICA-CONTRACTS-PERFORMANCE-01 — AXE B : optionnel, mais si fourni doit
  // respecter la même fourchette que la contrainte SQL (3 à 1000
  // caractères) — sinon on refuse tôt plutôt que de laisser la base rejeter
  // silencieusement une valeur hors bornes.
  const paymentTermsProvided = input.paymentTerms !== null && input.paymentTerms !== undefined && input.paymentTerms !== "";
  const paymentTerms = optionalText(input.paymentTerms, 1000);
  if (paymentTermsProvided && (paymentTerms === null || paymentTerms.length < 3)) {
    return { ok: false, error: "invalid_payment_terms" };
  }
  return {
    ok: true,
    value: {
      tenantId, propertyId, unitId, startDate, endDate, baseRentXaf, recurringChargesXaf,
      securityDepositXaf, initialPrepaymentAmountXaf,
      billingFrequency: input.billingFrequency as BillingFrequency,
      dueDay, generateDueDaysBefore,
      entryProrationMode: input.entryProrationMode as ProrationMode,
      exitProrationMode: input.exitProrationMode as ProrationMode,
      entryProrationOverrideXaf, entryProrationOverrideReason,
      exitProrationOverrideXaf, exitProrationOverrideReason,
      paymentTerms,
    },
  };
}

export function prepaymentCoverage(periodicTotalXaf: number, prepaymentAmountXaf: number) {
  if (!Number.isSafeInteger(periodicTotalXaf) || periodicTotalXaf <= 0
    || !Number.isSafeInteger(prepaymentAmountXaf) || prepaymentAmountXaf < 0) {
    return { fullPeriods: 0, remainderXaf: 0 };
  }
  return {
    fullPeriods: Math.floor(prepaymentAmountXaf / periodicTotalXaf),
    remainderXaf: prepaymentAmountXaf % periodicTotalXaf,
  };
}

export function calendarEntryProrationDetail(totalXaf: number, startDate: string, mode: ProrationMode) {
  const [year, month, day] = startDate.split("-").map(Number);
  const daysInPeriod = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const occupiedDays = mode === "none" ? daysInPeriod : daysInPeriod - day + 1;
  return {
    startDate,
    endDate: `${year}-${String(month).padStart(2, "0")}-${String(daysInPeriod).padStart(2, "0")}`,
    occupiedDays,
    daysInPeriod,
    amountXaf: mode === "none" ? totalXaf : Math.round((totalXaf * occupiedDays) / daysInPeriod),
  };
}

export function calendarEntryProration(totalXaf: number, startDate: string, mode: ProrationMode) {
  return calendarEntryProrationDetail(totalXaf, startDate, mode).amountXaf;
}

export function calendarExitProration(totalXaf: number, endedOn: string, mode: ProrationMode) {
  if (mode === "none") return totalXaf;
  const [year, month, day] = endedOn.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Math.round((totalXaf * day) / daysInMonth);
}

export function filterTenants(tenants: readonly TenantSummary[], query: string) {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return [...tenants];
  return tenants.filter((tenant) => `${tenant.fullName} ${tenant.phone ?? ""} ${tenant.email ?? ""}`.toLocaleLowerCase().includes(normalized));
}
