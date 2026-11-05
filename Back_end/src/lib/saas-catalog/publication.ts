import type { CatalogModule, LimitMap, SaasPackageCode } from "./types";

export const PROMOTION_DAY_MS = 24 * 60 * 60 * 1000;

const PACKAGE_CODES = ["free", "plus", "premium"] as const;

export type SaasCatalogErrorCode =
  | "LIMITS_NOT_APPROVED"
  | "SNAPSHOT_INVALID"
  | "PROMOTION_WINDOW"
  | "SCOPE_MISMATCH"
  | "NOT_FOUND"
  | "ADDON_INVALID";

export class SaasCatalogError extends Error {
  readonly code: SaasCatalogErrorCode;

  constructor(code: SaasCatalogErrorCode, message: string) {
    super(message);
    this.name = "SaasCatalogError";
    this.code = code;
  }
}

export interface OfferSnapshot {
  packages: Record<SaasPackageCode, CatalogModule[]>;
  promotion: {
    durationDays: number;
    modules: CatalogModule[];
  } | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseLimits(value: unknown): LimitMap {
  if (!isRecord(value)) {
    throw new SaasCatalogError("SNAPSHOT_INVALID", "limites inválidos");
  }
  const limits: LimitMap = {};
  for (const [metric, amount] of Object.entries(value)) {
    if (!metric || typeof amount !== "number" || !Number.isFinite(amount)) {
      throw new SaasCatalogError("SNAPSHOT_INVALID", "métrica inválida");
    }
    if (amount < 0 || !Number.isInteger(amount)) {
      throw new SaasCatalogError("SNAPSHOT_INVALID", "cota inválida");
    }
    limits[metric] = amount;
  }
  return limits;
}

export function parseCatalogModule(value: unknown): CatalogModule {
  if (!isRecord(value)) {
    throw new SaasCatalogError("SNAPSHOT_INVALID", "módulo inválido");
  }
  if (typeof value.key !== "string" || value.key.length === 0) {
    throw new SaasCatalogError("SNAPSHOT_INVALID", "chave de módulo ausente");
  }
  if (typeof value.write !== "boolean") {
    throw new SaasCatalogError("SNAPSHOT_INVALID", "escrita do módulo ausente");
  }
  if (
    !Array.isArray(value.features) ||
    value.features.some((feature) => typeof feature !== "string")
  ) {
    throw new SaasCatalogError(
      "SNAPSHOT_INVALID",
      "funções do módulo inválidas",
    );
  }
  return {
    key: value.key,
    features: [...value.features],
    write: value.write,
    limits: parseLimits(value.limits),
  };
}

function parseModules(value: unknown): CatalogModule[] {
  if (!Array.isArray(value)) {
    throw new SaasCatalogError("SNAPSHOT_INVALID", "lista de módulos inválida");
  }
  return value.map(parseCatalogModule);
}

/** Lê o JSON congelado da versão. Recusa forma que o resolvedor não entende. */
export function parseOfferSnapshot(value: unknown): OfferSnapshot {
  if (!isRecord(value) || !isRecord(value.packages)) {
    throw new SaasCatalogError("SNAPSHOT_INVALID", "snapshot inválido");
  }
  const packages = {} as OfferSnapshot["packages"];
  for (const code of PACKAGE_CODES) {
    packages[code] = parseModules(value.packages[code]);
  }
  if (packages.free.length === 0) {
    throw new SaasCatalogError(
      "SNAPSHOT_INVALID",
      "Free permanente ausente na versão",
    );
  }
  if (value.promotion == null) {
    return { packages, promotion: null };
  }
  if (!isRecord(value.promotion)) {
    throw new SaasCatalogError("SNAPSHOT_INVALID", "promoção inválida");
  }
  const durationDays = value.promotion.durationDays;
  if (
    typeof durationDays !== "number" ||
    !Number.isInteger(durationDays) ||
    durationDays <= 0
  ) {
    throw new SaasCatalogError(
      "SNAPSHOT_INVALID",
      "duração da promoção inválida",
    );
  }
  return {
    packages,
    promotion: {
      durationDays,
      modules: parseModules(value.promotion.modules),
    },
  };
}

export function moduleKeysOf(snapshot: OfferSnapshot): string[] {
  const keys = [
    ...snapshot.packages.free,
    ...snapshot.packages.plus,
    ...snapshot.packages.premium,
    ...(snapshot.promotion?.modules ?? []),
  ].map((module) => module.key);
  return [...new Set(keys)];
}

/**
 * Publicação comercial. Rascunho com `limitsApproved: false` para aqui,
 * antes de qualquer insert.
 */
export function assertPublishableOffer(input: {
  limitsApproved: boolean;
  snapshot: unknown;
}): OfferSnapshot {
  if (input.limitsApproved !== true) {
    throw new SaasCatalogError(
      "LIMITS_NOT_APPROVED",
      "versão com limites não aprovados não pode ser publicada",
    );
  }
  return parseOfferSnapshot(input.snapshot);
}

/** A data final fica na concessão. Não é recalculada quando a versão muda. */
export function assertPromotionWindow(
  startsAt: Date,
  endsAt: Date,
  durationDays: number,
): void {
  if (
    !(startsAt instanceof Date) ||
    !(endsAt instanceof Date) ||
    Number.isNaN(startsAt.getTime()) ||
    Number.isNaN(endsAt.getTime())
  ) {
    throw new SaasCatalogError(
      "PROMOTION_WINDOW",
      "datas da promoção inválidas",
    );
  }
  if (
    endsAt.getTime() - startsAt.getTime() !==
    durationDays * PROMOTION_DAY_MS
  ) {
    throw new SaasCatalogError(
      "PROMOTION_WINDOW",
      "a promoção precisa durar os dias congelados na versão concedida",
    );
  }
}
