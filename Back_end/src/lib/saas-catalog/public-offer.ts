/**
 * Oferta PÚBLICA do SaaS — Feature-022.3. Única fonte do que site, `/flow` e
 * checkout mostram como "o plano e o preço de hoje".
 *
 * É a versão que o cadastro entrega a quem chega (`signup_default`, respeitando
 * a vigência da liberação): a mesma da qual nasce a cotação de quem contrata
 * depois (D28). Só aparece quando a versão tem preço COMERCIAL (`approved`) e
 * Plus e Premium com valor mensal; preço de teste ou ausente devolve `null`, e
 * a tela mostra o estado "sem valores publicados" em vez de inventar número.
 *
 * Saída pública: sem id interno, sem snapshot, sem métrica que o cliente não
 * vê (`FLOW_METRICS`) e sem dado de organização. Nunca muda quem já assina.
 */

import type { Prisma, PrismaClient } from "@prisma/client";

import {
  SAAS_PACKAGE_LABEL,
  catalogLabelsFor,
  addonAmountText,
} from "./labels";
import { loadPackageLabels } from "./package-labels";
import { addonActivatesPaidProvider } from "./addon-check";
import { parseOfferSnapshot, type OfferSnapshot } from "./publication";
import { currentSignupRelease } from "./release";
import {
  effectiveTrialDays,
  resolveTrialPolicy,
  type TrialPolicy,
} from "./trial-policy";
import type { SaasPackageCode, SaasProductKey } from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

export interface PublicOfferLimit {
  label: string;
  unit: string | null;
  amount: number;
}

export interface PublicOfferModule {
  label: string;
  write: boolean;
  /** Fora do escopo do ciclo atual (D40): mostrado como "em breve". */
  planned: boolean;
  limits: PublicOfferLimit[];
}

export interface PublicOfferPackage {
  code: SaasPackageCode;
  label: string;
  /** Centavos de BRL. Basic (free) só tem preço se a versão o publicar (028.2). */
  monthlyCents: number | null;
  yearlyCents: number | null;
  modules: PublicOfferModule[];
  /**
   * Feature-074.9: indicação EXPLÍCITA de que o pacote inclui o
   * monitoramento avançado pela OAB (módulo `jur.sij` na versão). A página
   * não deduz isso pelo nome do plano nem pelo módulo de Processos.
   */
  oabMonitoring: boolean;
}

/** Recurso extra contratável (Feature-029). Sem módulo interno nem snapshot. */
export interface PublicOfferAddon {
  key: string;
  label: string;
  /** Ex.: "+5 Negócios abertos"; vazio para módulo avulso. */
  summary: string | null;
  /** Pacotes sobre os quais o extra se contrata. */
  packages: SaasPackageCode[];
  monthlyCents: number;
  yearlyCents: number | null;
  /** 042.3a: quantas vezes o cliente pode contratar o mesmo extra. */
  maxUnits: number;
  /** 042.3b: vale já, com a parte proporcional paga na hora. */
  immediate: boolean;
  /**
   * Feature-074.9: `false` = fora de venda (liga o fornecedor pago sem
   * confirmação comercial). A vitrine pública nem mostra; quem já contratou
   * mantém; contratar de novo é recusado no servidor.
   */
  onSale: boolean;
}

/** Serviço de cobrança única (029.4), pago à vista. */
export interface PublicOfferService {
  key: string;
  label: string;
  amountCents: number;
  packages: SaasPackageCode[];
}

export interface PublicOffer {
  productKey: SaasProductKey;
  versionNumber: number;
  currency: "BRL";
  packages: PublicOfferPackage[];
  addons: PublicOfferAddon[];
  services: PublicOfferService[];
  /** Dias de promoção gravados na versão (teto). `null` = a versão não tem promoção. */
  promotionDays: number | null;
  /**
   * Dias que um cadastro novo recebe agora. Mesma conta de `effectiveTrialDays`:
   * 0 quando o trial está desligado ou a versão não tem promoção.
   */
  trialDays: number;
  /**
   * Feature-074.1: o que a oferta CONFIRMA sobre o teste. `on` = há dias
   * para conceder agora; `off` = desligado (ou versão sem promoção);
   * `unknown` = a política não pôde ser lida, e a página não pode afirmar
   * nem negar o teste (nunca vira o teto da versão).
   */
  trialStatus: TrialStatus;
  /** `default` = sem linha de política (comportamento de sempre); `policy` = linha vigente. */
  trialSource: TrialPolicy["source"] | null;
}

export type TrialStatus = "on" | "off" | "unknown";

const ORDER: SaasPackageCode[] = ["free", "plus", "premium"];

/** Mapeia um snapshot comercial para a forma pública. Puro. */
export function toPublicOffer(
  productKey: SaasProductKey,
  versionNumber: number,
  snapshot: OfferSnapshot,
  labels: Record<SaasPackageCode, string> = SAAS_PACKAGE_LABEL,
): PublicOffer | null {
  const pricing = snapshot.pricing;
  if (pricing?.stage !== "approved") return null;
  const plus = pricing.packages.plus;
  const premium = pricing.packages.premium;
  if (!plus || !premium) return null;

  // Módulos e métricas visíveis dependem do PRODUTO (Flow ou Legispro).
  const catalog = catalogLabelsFor(productKey);
  const packages = ORDER.map((code): PublicOfferPackage => {
    const price = pricing.packages[code];
    return {
      code,
      label: labels[code],
      monthlyCents: price?.monthlyCents ?? null,
      yearlyCents: price?.yearlyCents ?? null,
      oabMonitoring: snapshot.packages[code].some((m) => m.key === "jur.sij"),
      modules: snapshot.packages[code].map((module) => {
        const meta = catalog.modules.find((m) => m.key === module.key);
        return {
          label: meta?.label ?? module.key,
          write: module.write,
          planned: meta?.planned === true,
          limits: Object.entries(module.limits).flatMap(([metric, amount]) => {
            const visible = catalog.metrics[metric];
            return visible
              ? [{ label: visible.label, unit: visible.unit, amount }]
              : [];
          }),
        };
      }),
    };
  });
  const addons = Object.entries(pricing.addons ?? {}).map(
    ([key, addon]): PublicOfferAddon => ({
      key,
      label: addon.label ?? key,
      summary:
        addon.stack === "add" && addon.metric && addon.amount
          ? addonAmountText(
              addon.metric,
              addon.amount,
              catalog.metrics[addon.metric],
            )
          : null,
      packages: [...addon.packages],
      monthlyCents: addon.monthlyCents,
      yearlyCents: addon.yearlyCents ?? null,
      maxUnits: addon.maxUnits ?? 1,
      immediate: addon.immediate === true,
      onSale: !addonActivatesPaidProvider(addon),
    }),
  );
  const services = Object.entries(pricing.services ?? {}).map(
    ([key, service]): PublicOfferService => ({
      key,
      label: service.label,
      amountCents: service.amountCents,
      packages: [...service.packages],
    }),
  );
  const promotionDays = snapshot.promotion?.durationDays ?? null;
  return applyPublicTrial(
    {
      productKey,
      versionNumber,
      currency: "BRL",
      packages,
      addons,
      services,
      promotionDays,
      trialDays: 0,
      trialStatus: "unknown",
      trialSource: null,
    },
    { enabled: true, durationDays: null, source: "default" },
  );
}

/** Aplica a política vigente sem alterar preço, pacote ou `promotionDays`. */
export function applyPublicTrial(
  offer: PublicOffer,
  policy: TrialPolicy,
): PublicOffer {
  const trialDays = effectiveTrialDays(policy, offer.promotionDays ?? 0);
  return {
    ...offer,
    trialDays,
    trialStatus: trialDays > 0 ? "on" : "off",
    trialSource: policy.source,
  };
}

/**
 * Feature-074.1: a política não pôde ser lida. Nunca anuncia o teto da versão
 * como teste confirmado: `trialDays` 0 (cliente antigo lê "sem teste", que não
 * promete nada) e `trialStatus` `unknown` (cliente novo oferece o exemplo e
 * tenta de novo).
 */
export function unknownPublicTrial(offer: PublicOffer): PublicOffer {
  return { ...offer, trialDays: 0, trialStatus: "unknown", trialSource: null };
}

/**
 * Oferta publicada hoje para um produto, ou `null` (sem liberação vigente, sem
 * preço comercial ou versão ilegível). Nunca lança: o site segue sem preço.
 */
export async function getPublicOffer(
  db: Db,
  productKey: SaasProductKey,
  now: Date = new Date(),
): Promise<PublicOffer | null> {
  try {
    const release = await currentSignupRelease(db, productKey, now);
    if (!release) return null;
    const version = await db.saasOfferVersion.findUnique({
      where: { id: release.offerVersionId },
      select: { versionNumber: true, snapshot: true },
    });
    if (!version) return null;
    const offer = toPublicOffer(
      productKey,
      version.versionNumber,
      parseOfferSnapshot(version.snapshot),
      await loadPackageLabels(db),
    );
    if (!offer) return null;
    // Feature-074.9: a vitrine pública só mostra o que está à venda.
    const onSale = { ...offer, addons: offer.addons.filter((a) => a.onSale) };
    return await withLiveTrial(db, productKey, onSale, now);
  } catch {
    return null;
  }
}

/**
 * Troca só o estado do teste pela política do produto. Falha aqui não esconde
 * o preço, mas também não confirma teste nenhum (Feature-074.1: antes, a falha
 * devolvia o teto da versão, ex. 90 dias, como se fosse a oferta vigente).
 */
async function withLiveTrial(
  db: Db,
  productKey: SaasProductKey,
  offer: PublicOffer,
  now: Date,
): Promise<PublicOffer> {
  try {
    const product = await db.saasProduct.findUnique({
      where: { key: productKey },
      select: { id: true },
    });
    if (!product) return unknownPublicTrial(offer);
    const policy = await resolveTrialPolicy(db, product.id, now);
    return applyPublicTrial(offer, policy);
  } catch {
    return unknownPublicTrial(offer);
  }
}
