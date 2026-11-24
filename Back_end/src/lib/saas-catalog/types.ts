/**
 * Tipos do catálogo comercial SaaS.
 *
 * O resolvedor continua puro: estes tipos não abrem banco nem emitem fatura.
 * A persistência mora em `repository.ts`. O trial de 7 dias do ciclo de vida
 * não entra aqui. Cotas de `draft-catalog.ts` não estão aprovadas (decisão D6)
 * e não podem ser publicadas.
 */

export type SaasProductKey = "leadforge_flow" | "erp_juridico";

export type SaasPackageCode = "free" | "plus" | "premium";

/** Situação de um item pago. Dados de teste no M1; nenhum gateway é chamado. */
export type PaidStanding =
  | "active"
  | "past_due"
  | "cancel_at_period_end"
  | "read_only"
  | "suspended"
  | "ended"
  | "refunded";

/** Ciclo de cobrança da assinatura paga. O Free não tem ciclo nem preço. */
export type SaasBillingCycle = "monthly" | "yearly";

/**
 * Pacotes que podem ter preço na versão. Plus e Premium sempre; o Basic (`free`)
 * só quando a versão publica `pricing.packages.free` (Feature-028.2) — sem essa
 * chave ele segue gratuito e não se assina.
 */
export type SaasPricedPackageCode = SaasPackageCode;

/**
 * `internal_test`: valores de teste interno (D6), nunca tabela de venda.
 * `approved`: preço comercial aprovado pelo proprietário (ainda não existe).
 */
export type OfferPricingStage = "internal_test" | "approved";

/** Centavos inteiros de BRL. Sem decimal, sem float. */
export interface PackagePrice {
  monthlyCents: number;
  yearlyCents?: number;
}

/**
 * Complemento pago (D26). Identificador e preço próprios, congelados na versão.
 * `packages` diz com quais pacotes ele é compatível; fora deles não se contrata
 * nem se renova. `grant` liga um módulo avulso; `add` soma cota numa métrica.
 */
export interface AddonOffer extends PackagePrice {
  /** Nome mostrado ao cliente (Feature-029). Sem ele vale a chave. */
  label?: string;
  stack: "grant" | "add";
  moduleKey: string;
  metric?: string;
  amount?: number;
  /**
   * 042.3a: quantas vezes o mesmo extra pode ser contratado (1..10; ausente =
   * 1). Só em extra de cota (`add`): cada unidade soma `amount` de novo.
   */
  maxUnits?: number;
  /**
   * 042.3b: contratado no meio do período, vale já — o cliente paga a parte
   * proporcional na hora (Pix ou cartão). Ausente = só na renovação (D26).
   */
  immediate?: boolean;
  module?: CatalogModule;
  packages: SaasPricedPackageCode[];
}

/**
 * Serviço de cobrança única (Feature-029.4): implantação assistida,
 * treinamento… Valor em centavos, pago à vista; `packages` diz quais planos
 * podem contratar.
 */
/**
 * Chave reservada da recarga de saldo de IA (Feature-027.3): usa o mesmo pedido
 * de cobrança única, com valor escolhido pelo titular. O catálogo recusa
 * serviço com esta chave.
 */
export const AI_CREDIT_SERVICE_KEY = "ai_credit";

/**
 * 042.3b: chave reservada do pedido avulso da parte proporcional de um extra
 * contratado no meio do período. O catálogo recusa serviço com esta chave.
 */
export const ADDON_PRORATION_SERVICE_KEY = "addon_proration";

export interface ServiceOffer {
  label: string;
  amountCents: number;
  packages: SaasPackageCode[];
}

/** Preço congelado na versão da oferta. Opcional: versões antigas não têm. */
export interface OfferPricing {
  stage: OfferPricingStage;
  currency: "BRL";
  packages: Partial<Record<SaasPricedPackageCode, PackagePrice>>;
  addons?: Record<string, AddonOffer>;
  /** Serviços de cobrança única (029.4), fora do fluxo recorrente. */
  services?: Record<string, ServiceOffer>;
}

/** Métrica nomeada. Função interna do módulo não entra aqui. */
export type LimitMap = Record<string, number>;

export interface CatalogModule {
  key: string;
  /** Funções cobertas pelo módulo. Não têm preço próprio. */
  features: readonly string[];
  /** false = leitura (ex.: marketing no Plus). */
  write: boolean;
  limits: LimitMap;
}

export interface CommercialOfferVersion {
  id: string;
  productKey: SaasProductKey;
  /** D6: enquanto false, os números são rascunho e não autorizam cobrança. */
  limitsApproved: boolean;
  packages: Record<SaasPackageCode, readonly CatalogModule[]>;
  /** Ausente em versão sem preço; com `packages.free`, o Basic é pago (028.2). */
  pricing?: OfferPricing;
  /** Benefícios extras da promoção. Duração congelada na concessão, não aqui. */
  promotion: {
    durationDays: number;
    modules: readonly CatalogModule[];
  } | null;
}

export interface PromotionGrant {
  organizationId: string;
  productKey: SaasProductKey;
  offerVersionId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface PackageSubscription {
  organizationId: string;
  productKey: SaasProductKey;
  offerVersionId: string;
  packageCode: SaasPackageCode;
  standing: PaidStanding;
  /** Fim do período pago ou da carência. `past_due` e cancelamento usam esta data. */
  periodEndsAt: Date | null;
}

export interface AddonGrant {
  organizationId: string;
  productKey: SaasProductKey;
  offerVersionId: string;
  moduleKey: string;
  /**
   * `grant`: liga o módulo se ele ainda não estiver no direito.
   * Não aumenta cota de módulo que o pacote já inclui.
   * `add`: soma `amount` na métrica. Complemento de usuário, arquivo ou conexão.
   */
  stack: "grant" | "add";
  metric: string | null;
  amount: number | null;
  standing: PaidStanding;
  periodEndsAt: Date | null;
  /** Módulo avulso que não está no pacote. Ignorado quando `stack` é `add`. */
  module: CatalogModule | null;
}

/**
 * Kill switch do módulo.
 *
 * `block_create` suspende crescimento: leitura e exportação autorizadas
 * continuam. `emergency` é incidente técnico e corta também leitura e
 * exportação. Ausência não concede módulo.
 */
export type TechnicalModuleFlag = "block_create" | "emergency";

export interface EffectiveRightsInput {
  organizationId: string;
  productKey: SaasProductKey;
  offer: CommercialOfferVersion;
  promotion: PromotionGrant | null;
  paidPackage: PackageSubscription | null;
  addons: readonly AddonGrant[];
  /** Consumo atual por módulo e métrica. O cliente não informa isso ao resolver. */
  usage: Readonly<Record<string, Readonly<Record<string, number>>>>;
  technicalFlags?: Readonly<Record<string, TechnicalModuleFlag>>;
  /**
   * D25: houve assinatura paga ativada. A promoção não aplica mais, mesmo
   * dentro da janela concedida. Ausente = como antes (nada muda).
   */
  promotionForfeited?: boolean;
  /**
   * D2: pacote cujo direito de operar acabou (suspensão, fim, estorno). Os
   * módulos dele que não operam por outra fonte ficam em leitura e
   * exportação, sem criar. Ausente = como antes.
   */
  endedPaidPackage?: SaasPackageCode | null;
  /**
   * D2 entre versões da oferta: módulos que existiam numa versão anterior e não
   * existem na vigente ficam em leitura e exportação, sem criar. Ausente =
   * como antes.
   */
  legacyModules?: readonly CatalogModule[];
  now: Date;
}

export interface ResolvedModule {
  moduleKey: string;
  access: "operate" | "read_export";
  write: boolean;
  limits: LimitMap;
  used: LimitMap;
  overQuota: boolean;
  canCreate: boolean;
  canRead: boolean;
  canExport: boolean;
  killedByFlag: boolean;
  sources: readonly string[];
}

export interface SaasAdminCatalogVersion {
  id: string;
  versionNumber: number;
  limitsApproved: boolean;
  publishedAt: string | null;
  published: boolean;
}

export interface SaasAdminCatalogProduct {
  key: string;
  name: string;
  modules: { key: string; name: string }[];
  versions: SaasAdminCatalogVersion[];
}

export interface SaasAdminCatalog {
  products: SaasAdminCatalogProduct[];
}

export interface SaasAdminOrganizationListItem {
  id: string;
  name: string;
  createdAt: string;
  products: {
    key: string;
    name: string;
    versionNumber: number;
    published: boolean;
    promotionEndsAt: string | null;
    /** Isento de cobrança neste produto (Feature-048.8): pacote concedido em vigor. */
    exempt: boolean;
    /** Fim da isenção; nulo = sem prazo (só vale com `exempt`). */
    exemptEndsAt: string | null;
  }[];
}

export interface SaasAdminOrganizationList {
  page: number;
  pageSize: number;
  total: number;
  items: SaasAdminOrganizationListItem[];
}

export interface SaasAdminOrganizationDetail {
  id: string;
  name: string;
  createdAt: string;
  calculatedAt: string;
  products: {
    key: string;
    name: string;
    offerVersion: SaasAdminCatalogVersion;
    promotions: { startsAt: string; endsAt: string }[];
    packages: {
      packageCode: string;
      standing: string;
      periodEndsAt: string | null;
      simulated: boolean;
    }[];
    addons: {
      moduleKey: string;
      stack: string;
      standing: string;
      simulated: boolean;
    }[];
    rights: EffectiveRights | null;
    rightsBlocked: string | null;
  }[];
}

export interface EffectiveRights {
  organizationId: string;
  productKey: SaasProductKey;
  offerVersionId: string;
  promotionApplies: boolean;
  paidPackageApplies: boolean;
  /**
   * Pacote efetivo da organização: o pago em vigor (`plus`/`premium`) ou
   * `free` quando não há pacote em vigor (a promoção não muda o plano).
   * Serve para segmentar comunicação; não decide direito algum.
   */
  packageCode: SaasPackageCode;
  /** Esta função nunca emite cobrança. Promoção não gera fatura. */
  generatesInvoice: false;
  modules: readonly ResolvedModule[];
}
