import type {
  CatalogModule,
  LimitMap,
  AddonOffer,
  OfferPricing,
  PackagePrice,
  SaasPackageCode,
  SaasPricedPackageCode,
  ServiceOffer,
} from "./types";
import { ADDON_PRORATION_SERVICE_KEY, AI_CREDIT_SERVICE_KEY } from "./types";

export const PROMOTION_DAY_MS = 24 * 60 * 60 * 1000;

const PACKAGE_CODES = ["free", "plus", "premium"] as const;

export type SaasCatalogErrorCode =
  | "LIMITS_NOT_APPROVED"
  | "SNAPSHOT_INVALID"
  | "PROMOTION_WINDOW"
  | "SCOPE_MISMATCH"
  | "NOT_FOUND"
  | "ADDON_INVALID"
  | "PRICING_INVALID"
  | "RELEASE_FORBIDDEN"
  | "RELEASE_INVALID"
  /** Feature-076.3: a pessoa já usou o teste deste produto (`SaasTrialClaim`). */
  | "TRIAL_ALREADY_USED"
  /** Feature-076.3: sem segredo ou sem backfill; teste indisponível. */
  | "TRIAL_UNAVAILABLE";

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
  /** Ausente em versão sem preço. Nunca preenchido por omissão. */
  pricing?: OfferPricing;
}

/** R$ 100.000,00 em centavos: teto contra erro de unidade (reais × 100). */
export const MAX_PRICE_CENTS = 10_000_000;
const PRICED_PACKAGES = ["free", "plus", "premium"] as const;
/**
 * Complemento se contrata sobre pacote pago. Plus e Premium sempre; o Basic
 * (`free`) só quando a versão dá preço a ele (028.2, Feature-043): sem preço o
 * Basic não tem assinatura onde somar o extra.
 */
const ADDON_PACKAGES = ["plus", "premium"] as const;
const ADDON_PACKAGES_WITH_PAID_BASIC = ["free", "plus", "premium"] as const;
const PRICING_STAGES = ["internal_test", "approved"] as const;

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

function parsePriceCents(value: unknown, label: string): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value <= 0 ||
    value > MAX_PRICE_CENTS
  ) {
    throw new SaasCatalogError(
      "PRICING_INVALID",
      `${label} precisa ser inteiro de centavos entre 1 e ${MAX_PRICE_CENTS}`,
    );
  }
  return value;
}

/**
 * Preço da versão. Só Plus e Premium, em centavos de BRL. O Free não aceita
 * preço: a chave é recusada, não ignorada.
 */
export function parseOfferPricing(value: unknown): OfferPricing {
  if (!isRecord(value) || !isRecord(value.packages)) {
    throw new SaasCatalogError("PRICING_INVALID", "preço inválido");
  }
  const stage = PRICING_STAGES.find((item) => item === value.stage);
  if (!stage) {
    throw new SaasCatalogError("PRICING_INVALID", "etapa do preço inválida");
  }
  if (value.currency !== "BRL") {
    throw new SaasCatalogError("PRICING_INVALID", "moeda precisa ser BRL");
  }
  const packages: OfferPricing["packages"] = {};
  for (const [code, raw] of Object.entries(value.packages)) {
    if (!PRICED_PACKAGES.includes(code as SaasPricedPackageCode)) {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        `pacote sem preço permitido: ${code}`,
      );
    }
    if (!isRecord(raw)) {
      throw new SaasCatalogError("PRICING_INVALID", "preço do pacote inválido");
    }
    for (const field of Object.keys(raw)) {
      if (field !== "monthlyCents" && field !== "yearlyCents") {
        throw new SaasCatalogError(
          "PRICING_INVALID",
          `campo de preço desconhecido: ${field}`,
        );
      }
    }
    const price: PackagePrice = {
      monthlyCents: parsePriceCents(raw.monthlyCents, `${code}.monthlyCents`),
    };
    if (raw.yearlyCents !== undefined) {
      price.yearlyCents = parsePriceCents(
        raw.yearlyCents,
        `${code}.yearlyCents`,
      );
    }
    packages[code as SaasPricedPackageCode] = price;
  }
  if (Object.keys(packages).length === 0) {
    throw new SaasCatalogError("PRICING_INVALID", "preço sem pacote");
  }
  return {
    stage,
    currency: "BRL",
    packages,
    ...(value.addons == null
      ? {}
      : {
          addons: parseAddons(value.addons, {
            basicPaid: packages.free !== undefined,
          }),
        }),
    ...(value.services == null
      ? {}
      : { services: parseServices(value.services) }),
  };
}

const SERVICE_FIELDS = new Set(["label", "amountCents", "packages"]);

/**
 * Serviços de cobrança única (Feature-029.4): implantação, treinamento… Ficam
 * fora de `addons` de propósito: nada do fluxo recorrente (cotação, renovação,
 * resolvedor de direitos) os enxerga. Campo desconhecido é recusado.
 */
function parseServices(value: unknown): Record<string, ServiceOffer> {
  if (!isRecord(value)) {
    throw new SaasCatalogError("PRICING_INVALID", "serviços inválidos");
  }
  const services: Record<string, ServiceOffer> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!ADDON_KEY.test(key) || !isRecord(raw)) {
      throw new SaasCatalogError("PRICING_INVALID", `serviço inválido: ${key}`);
    }
    if (key === AI_CREDIT_SERVICE_KEY) {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        `${key} é reservado para a recarga de IA`,
      );
    }
    if (key === ADDON_PRORATION_SERVICE_KEY) {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        `${key} é reservado para a cobrança proporcional de extras`,
      );
    }
    for (const field of Object.keys(raw)) {
      if (!SERVICE_FIELDS.has(field)) {
        throw new SaasCatalogError(
          "PRICING_INVALID",
          `campo de serviço desconhecido: ${field}`,
        );
      }
    }
    if (
      typeof raw.label !== "string" ||
      raw.label.trim().length < 2 ||
      raw.label.length > 60 ||
      /[\u0000-\u001f\u007f<>]/.test(raw.label)
    ) {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        `${key}.label inválido (2 a 60 caracteres, sem controle)`,
      );
    }
    if (
      !Array.isArray(raw.packages) ||
      raw.packages.length === 0 ||
      new Set(raw.packages).size !== raw.packages.length ||
      raw.packages.some(
        (code) => !(PACKAGE_CODES as readonly string[]).includes(code),
      )
    ) {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        `${key}.packages precisa listar ao menos um plano`,
      );
    }
    services[key] = {
      label: raw.label.trim(),
      amountCents: parsePriceCents(raw.amountCents, `${key}.amountCents`),
      packages: [...(raw.packages as SaasPackageCode[])],
    };
  }
  return services;
}

const ADDON_KEY = /^[a-z][a-z0-9_]{1,59}$/;
const ADDON_FIELDS = new Set([
  "stack",
  "moduleKey",
  "label",
  "metric",
  "amount",
  "module",
  "packages",
  "monthlyCents",
  "yearlyCents",
  "maxUnits",
  "immediate",
]);

/** 042.3a: teto técnico de unidades de um mesmo extra (o banco também confere). */
export const MAX_ADDON_UNITS = 10;

/** Complementos precificados da versão. Campo desconhecido é recusado. */
function parseAddons(
  value: unknown,
  options: { basicPaid: boolean },
): Record<string, AddonOffer> {
  const allowed: readonly string[] = options.basicPaid
    ? ADDON_PACKAGES_WITH_PAID_BASIC
    : ADDON_PACKAGES;
  if (!isRecord(value)) {
    throw new SaasCatalogError("PRICING_INVALID", "complementos inválidos");
  }
  const addons: Record<string, AddonOffer> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!ADDON_KEY.test(key) || !isRecord(raw)) {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        `complemento inválido: ${key}`,
      );
    }
    for (const field of Object.keys(raw)) {
      if (!ADDON_FIELDS.has(field)) {
        throw new SaasCatalogError(
          "PRICING_INVALID",
          `campo de complemento desconhecido: ${field}`,
        );
      }
    }
    if (raw.stack !== "grant" && raw.stack !== "add") {
      throw new SaasCatalogError("PRICING_INVALID", `${key}.stack inválido`);
    }
    if (typeof raw.moduleKey !== "string" || raw.moduleKey.length === 0) {
      throw new SaasCatalogError("PRICING_INVALID", `${key}.moduleKey ausente`);
    }
    if (
      !Array.isArray(raw.packages) ||
      raw.packages.length === 0 ||
      new Set(raw.packages).size !== raw.packages.length ||
      raw.packages.some((code) => !allowed.includes(code as string))
    ) {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        options.basicPaid
          ? `${key}.packages precisa listar Basic, Plus e/ou Premium`
          : `${key}.packages precisa listar Plus e/ou Premium (o Basic só com preço)`,
      );
    }
    const addon: AddonOffer = {
      stack: raw.stack,
      moduleKey: raw.moduleKey,
      packages: [...(raw.packages as SaasPricedPackageCode[])],
      monthlyCents: parsePriceCents(raw.monthlyCents, `${key}.monthlyCents`),
    };
    if (raw.label !== undefined) {
      if (
        typeof raw.label !== "string" ||
        raw.label.trim().length < 2 ||
        raw.label.length > 60 ||
        /[\u0000-\u001f\u007f<>]/.test(raw.label)
      ) {
        throw new SaasCatalogError(
          "PRICING_INVALID",
          `${key}.label inválido (2 a 60 caracteres, sem controle)`,
        );
      }
      addon.label = raw.label.trim();
    }
    if (raw.yearlyCents !== undefined) {
      addon.yearlyCents = parsePriceCents(
        raw.yearlyCents,
        `${key}.yearlyCents`,
      );
    }
    if (raw.immediate !== undefined) {
      if (typeof raw.immediate !== "boolean") {
        throw new SaasCatalogError(
          "PRICING_INVALID",
          `${key}.immediate precisa ser verdadeiro ou falso`,
        );
      }
      if (raw.immediate) addon.immediate = true;
    }
    if (raw.stack === "add") {
      if (
        typeof raw.metric !== "string" ||
        raw.metric.length === 0 ||
        typeof raw.amount !== "number" ||
        !Number.isSafeInteger(raw.amount) ||
        raw.amount <= 0 ||
        raw.module !== undefined
      ) {
        throw new SaasCatalogError(
          "PRICING_INVALID",
          `${key}: complemento de cota exige métrica e quantidade`,
        );
      }
      addon.metric = raw.metric;
      addon.amount = raw.amount;
      if (raw.maxUnits !== undefined) {
        if (
          typeof raw.maxUnits !== "number" ||
          !Number.isInteger(raw.maxUnits) ||
          raw.maxUnits < 1 ||
          raw.maxUnits > MAX_ADDON_UNITS
        ) {
          throw new SaasCatalogError(
            "PRICING_INVALID",
            `${key}.maxUnits precisa ser inteiro de 1 a ${MAX_ADDON_UNITS}`,
          );
        }
        if (raw.maxUnits > 1) addon.maxUnits = raw.maxUnits;
      }
    } else {
      if (raw.maxUnits !== undefined && raw.maxUnits !== 1) {
        throw new SaasCatalogError(
          "PRICING_INVALID",
          `${key}: módulo avulso se contrata uma vez só`,
        );
      }
      if (raw.metric !== undefined || raw.amount !== undefined) {
        throw new SaasCatalogError(
          "PRICING_INVALID",
          `${key}: módulo avulso não leva métrica`,
        );
      }
      const catalogModule = parseCatalogModule(raw.module);
      if (catalogModule.key !== raw.moduleKey) {
        throw new SaasCatalogError(
          "PRICING_INVALID",
          `${key}: módulo diferente de moduleKey`,
        );
      }
      addon.module = catalogModule;
    }
    addons[key] = addon;
  }
  return addons;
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
  const pricing =
    value.pricing == null ? undefined : parseOfferPricing(value.pricing);
  const withPricing = pricing ? { pricing } : {};
  if (value.promotion == null) {
    return { packages, promotion: null, ...withPricing };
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
    ...withPricing,
  };
}

export function moduleKeysOf(snapshot: OfferSnapshot): string[] {
  const keys = [
    ...snapshot.packages.free,
    ...snapshot.packages.plus,
    ...snapshot.packages.premium,
    ...(snapshot.promotion?.modules ?? []),
  ].map((module) => module.key);
  for (const addon of Object.values(snapshot.pricing?.addons ?? {})) {
    keys.push(addon.moduleKey);
  }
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

/**
 * Janela de um trial CONFIGURADO (Feature-048.2): dias inteiros, de 1 até o teto
 * (a duração congelada na versão). Quem não passa por política continua usando
 * `assertPromotionWindow`, que exige a duração exata da versão.
 */
export function assertTrialWindow(
  startsAt: Date,
  endsAt: Date,
  maxDays: number,
): void {
  const diff = endsAt.getTime() - startsAt.getTime();
  if (
    Number.isNaN(diff) ||
    diff < PROMOTION_DAY_MS ||
    diff > maxDays * PROMOTION_DAY_MS ||
    diff % PROMOTION_DAY_MS !== 0
  ) {
    throw new SaasCatalogError(
      "PROMOTION_WINDOW",
      "o trial precisa ter dias inteiros, de 1 até a duração da versão concedida",
    );
  }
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
