/**
 * Versão comercial do módulo. Pura: não abre banco e não cobra.
 *
 * Publicar congela a versão. Uma edição posterior abre a próxima, em rascunho.
 * A versão já publicada conserva centavos, etapa e cotas. Cota 0 não é
 * ilimitada. Preço de teste não entra na ficha pública.
 */

export type MarketplaceAvailability =
  | "draft"
  | "in_development"
  | "private_beta"
  | "public_beta"
  | "coming_soon"
  | "published"
  | "temporarily_unavailable"
  | "discontinued"
  | "archived";

export type PriceStage = "draft" | "internal_test" | "approved";

export interface LimitMetric {
  metric: string;
  included: number;
  /** Só é ilimitado quando este campo é true. */
  unlimited: boolean;
}

export interface CommercialVersion {
  versionNumber: number;
  status: "draft" | "published";
  monthlyCents: number | null;
  yearlyCents: number | null;
  priceStage: PriceStage;
  limits: LimitMetric[];
}

export interface ModuleCommercialState {
  availability: MarketplaceAvailability;
  visible: boolean;
  versions: CommercialVersion[];
}

export interface CommercialEdit {
  availability: MarketplaceAvailability;
  visible: boolean;
  monthlyCents: number | null;
  yearlyCents: number | null;
  priceStage: PriceStage;
  limits: LimitMetric[];
}

export class MarketplaceRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MarketplaceRuleError";
  }
}

const PUBLIC_AVAILABILITY = new Set<MarketplaceAvailability>([
  "published",
  "coming_soon",
]);

export function limitText(limit: LimitMetric): string {
  if (limit.unlimited) return `${limit.metric}: ilimitado`;
  if (limit.included === 0) return `${limit.metric}: 0 (não incluído)`;
  return `${limit.metric}: ${limit.included}`;
}

function copyLimits(limits: readonly LimitMetric[]): LimitMetric[] {
  return limits.map((limit) => ({ ...limit }));
}

function draftFrom(
  edit: CommercialEdit,
  versionNumber: number,
): CommercialVersion {
  if (edit.priceStage === "approved" && edit.monthlyCents === null) {
    throw new MarketplaceRuleError(
      "Preço aprovado precisa de um valor mensal. Zero é gratuito; vazio não publica.",
    );
  }
  return {
    versionNumber,
    status: "draft",
    monthlyCents: edit.monthlyCents,
    yearlyCents: edit.yearlyCents,
    priceStage: edit.priceStage,
    limits: copyLimits(edit.limits),
  };
}

/** Grava a intenção no rascunho. Versão publicada não muda. */
export function saveDraft(
  state: ModuleCommercialState,
  edit: CommercialEdit,
): ModuleCommercialState {
  const versions = state.versions.map((version) => ({
    ...version,
    limits: copyLimits(version.limits),
  }));
  const latest = versions.at(-1);
  if (!latest) {
    versions.push(draftFrom(edit, 1));
  } else if (latest.status === "draft") {
    versions[versions.length - 1] = draftFrom(edit, latest.versionNumber);
  } else {
    versions.push(draftFrom(edit, latest.versionNumber + 1));
  }
  return {
    availability: edit.availability,
    visible: edit.visible,
    versions,
  };
}

/** Congela o rascunho atual. Quem já viu a versão anterior continua nela. */
export function publishDraft(
  state: ModuleCommercialState,
): ModuleCommercialState {
  const versions = state.versions.map((version) => ({
    ...version,
    limits: copyLimits(version.limits),
  }));
  const latest = versions.at(-1);
  if (!latest || latest.status !== "draft") {
    throw new MarketplaceRuleError("Não há rascunho para publicar.");
  }
  if (
    state.availability !== "published" &&
    state.availability !== "coming_soon"
  ) {
    throw new MarketplaceRuleError(
      "A publicação exige disponibilidade Publicado ou Em breve.",
    );
  }
  if (latest.priceStage === "approved" && latest.monthlyCents === null) {
    throw new MarketplaceRuleError(
      "Preço aprovado precisa de um valor mensal. Zero é gratuito; vazio não publica.",
    );
  }
  versions[versions.length - 1] = { ...latest, status: "published" };
  return {
    availability: state.availability,
    visible: true,
    versions,
  };
}

export interface PublicModuleCard {
  key: string;
  name: string;
  summary: string;
  category: string;
  state: "disponivel" | "em_breve";
  monthlyCents: number | null;
  yearlyCents: number | null;
  limits: string[];
  versionNumber: number | null;
  purchasable: false;
}

/** Ficha pública. Sem custo, sem margem e sem preço de teste. */
export function toPublicModule(input: {
  moduleKey: string;
  name: string;
  summary: string;
  category: string;
  state: ModuleCommercialState;
}): PublicModuleCard | null {
  if (!input.state.visible) return null;
  if (!PUBLIC_AVAILABILITY.has(input.state.availability)) return null;
  const published = [...input.state.versions]
    .reverse()
    .find((version) => version.status === "published");
  if (input.state.availability === "coming_soon") {
    return {
      key: input.moduleKey,
      name: input.name,
      summary: input.summary,
      category: input.category,
      state: "em_breve",
      monthlyCents: null,
      yearlyCents: null,
      limits: [],
      versionNumber: published?.versionNumber ?? null,
      purchasable: false,
    };
  }
  if (!published) return null;
  const showPrice = published.priceStage === "approved";
  return {
    key: input.moduleKey,
    name: input.name,
    summary: input.summary,
    category: input.category,
    state: "disponivel",
    monthlyCents: showPrice ? published.monthlyCents : null,
    yearlyCents: showPrice ? published.yearlyCents : null,
    limits: published.limits.map(limitText),
    versionNumber: published.versionNumber,
    purchasable: false,
  };
}
