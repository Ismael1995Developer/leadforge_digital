import type { Prisma, PrismaClient } from "@prisma/client";

import {
  assertPromotionWindow,
  assertTrialWindow,
  assertPublishableOffer,
  moduleKeysOf,
  parseCatalogModule,
  parseOfferSnapshot,
  PROMOTION_DAY_MS,
  SaasCatalogError,
  type OfferSnapshot,
} from "./publication";
import { effectiveTrialDays, resolveTrialPolicy } from "./trial-policy";
import {
  NEVER_PAID_STATUSES,
  projectSubscription,
  type SubscriptionProjection,
  type SubscriptionRow,
} from "../saas-billing/standing";
import { isTerminal } from "../saas-billing/state-machine";
import { resolveEffectiveRights } from "./resolve";
import { AuthorizedOrganizationScope } from "./scope";
import {
  recordTrialClaims,
  trialDecision,
  type TrialClaimGate,
} from "../saas-signup/trial-claim-store";
import type {
  AddonGrant,
  CatalogModule,
  EffectiveRights,
  EffectiveRightsInput,
  PackageSubscription,
  PaidStanding,
  PromotionGrant,
  SaasAdminCatalog,
  SaasAdminOrganizationDetail,
  SaasAdminOrganizationList,
  SaasPackageCode,
  SaasProductKey,
} from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

const PRODUCT_KEYS: readonly SaasProductKey[] = [
  "leadforge_flow",
  "erp_juridico",
];

const IN_FORCE: readonly PaidStanding[] = [
  "active",
  "past_due",
  "cancel_at_period_end",
  "read_only",
];

function asProductKey(value: string): SaasProductKey {
  if (PRODUCT_KEYS.includes(value as SaasProductKey)) {
    return value as SaasProductKey;
  }
  throw new SaasCatalogError("SCOPE_MISMATCH", "produto fora do catálogo");
}

function snapshotJson(snapshot: OfferSnapshot): Prisma.InputJsonValue {
  return snapshot as unknown as Prisma.InputJsonValue;
}

/**
 * Persistência do catálogo. Não cria fatura, não chama gateway e não lê
 * `Tenant`. Quem chama passa uma transação: concessão e evento entram juntos.
 * O `organizationId` usado é o do escopo já carregado, nunca um corpo de request.
 */
export async function insertOrganization(
  tx: Prisma.TransactionClient,
  name: string,
): Promise<{ id: string }> {
  if (!name.trim()) {
    throw new SaasCatalogError(
      "SNAPSHOT_INVALID",
      "nome da organização ausente",
    );
  }
  return tx.saasOrganization.create({
    data: { name },
    select: { id: true },
  });
}

export async function insertProduct(
  tx: Prisma.TransactionClient,
  input: { key: SaasProductKey; name: string },
): Promise<{ id: string }> {
  return tx.saasProduct.create({
    data: { key: input.key, name: input.name },
    select: { id: true },
  });
}

export async function insertModule(
  tx: Prisma.TransactionClient,
  input: { productId: string; key: string; name: string },
): Promise<{ id: string }> {
  return tx.saasModule.create({
    data: input,
    select: { id: true },
  });
}

export async function publishOfferVersion(
  tx: Prisma.TransactionClient,
  input: {
    productId: string;
    versionNumber: number;
    limitsApproved: boolean;
    snapshot: unknown;
    now: Date;
  },
): Promise<{ id: string }> {
  const snapshot = assertPublishableOffer(input);
  const modules = await tx.saasModule.findMany({
    where: { productId: input.productId },
    select: { key: true },
  });
  const known = new Set(modules.map((module) => module.key));
  for (const key of moduleKeysOf(snapshot)) {
    if (!known.has(key)) {
      throw new SaasCatalogError(
        "SNAPSHOT_INVALID",
        "snapshot cita módulo que o produto não tem",
      );
    }
  }
  return tx.saasOfferVersion.create({
    data: {
      productId: input.productId,
      versionNumber: input.versionNumber,
      limitsApproved: true,
      publishedAt: input.now,
      snapshot: snapshotJson(snapshot),
    },
    select: { id: true },
  });
}

export async function bindOrganizationProduct(
  tx: Prisma.TransactionClient,
  input: {
    scope: AuthorizedOrganizationScope;
    productKey: SaasProductKey;
    offerVersionId: string;
  },
): Promise<{ id: string }> {
  const organizationId = input.scope.organizationId;
  const organization = await tx.saasOrganization.findUnique({
    where: { id: organizationId },
    select: { id: true },
  });
  if (!organization) {
    throw new SaasCatalogError("NOT_FOUND", "organização inexistente");
  }
  const product = await tx.saasProduct.findUnique({
    where: { key: input.productKey },
    select: { id: true },
  });
  if (!product) {
    throw new SaasCatalogError("NOT_FOUND", "produto inexistente");
  }
  const version = await tx.saasOfferVersion.findFirst({
    where: { id: input.offerVersionId, productId: product.id },
  });
  if (!version?.limitsApproved || !version.publishedAt) {
    throw new SaasCatalogError(
      "LIMITS_NOT_APPROVED",
      "só uma versão publicada e aprovada pode ser concedida",
    );
  }
  const binding = await tx.saasOrganizationProduct.create({
    data: {
      organizationId,
      productId: product.id,
      offerVersionId: version.id,
    },
    select: { id: true },
  });
  await tx.saasGrantEvent.create({
    data: {
      organizationId,
      productId: product.id,
      kind: "organization_product_bound",
      payload: { offerVersionId: version.id },
    },
  });
  return binding;
}

export async function grantInitialPromotion(
  tx: Prisma.TransactionClient,
  input: {
    scope: AuthorizedOrganizationScope;
    productKey: SaasProductKey;
    startsAt: Date;
    endsAt: Date;
    /** Trial configurado (048.2): aceita menos dias que a versão, nunca mais. */
    allowShorter?: boolean;
    /**
     * Feature-076.3: quem recebe o teste (e-mail canônico e identidades). Toda
     * concessão passa por aqui: confere e grava o `SaasTrialClaim` na mesma
     * transação. Obrigatório para que nenhum chamador novo o esqueça.
     */
    trialClaims: TrialClaimGate;
  },
): Promise<{ id: string }> {
  const bound = await requireBinding(tx, input.scope, input.productKey);
  const snapshot = parseOfferSnapshot(bound.offerVersion.snapshot);
  if (!snapshot.promotion) {
    throw new SaasCatalogError(
      "PROMOTION_WINDOW",
      "a versão concedida não tem promoção",
    );
  }
  if (input.allowShorter) {
    assertTrialWindow(
      input.startsAt,
      input.endsAt,
      snapshot.promotion.durationDays,
    );
  } else {
    assertPromotionWindow(
      input.startsAt,
      input.endsAt,
      snapshot.promotion.durationDays,
    );
  }
  // Feature-076.3: segunda conferência, sob o lock do produto. Quem chama já
  // decidiu "sem teste" para quem usou ou quando está indisponível; chegar
  // aqui assim é corrida ou chamador novo: recusa e desfaz a transação.
  const decision = await trialDecision(
    tx,
    bound.productId,
    input.trialClaims,
    input.startsAt,
  );
  if (decision === "already_used") {
    throw new SaasCatalogError(
      "TRIAL_ALREADY_USED",
      "o teste deste produto já foi usado por esta pessoa",
    );
  }
  if (decision === "unavailable") {
    throw new SaasCatalogError(
      "TRIAL_UNAVAILABLE",
      "registro contra teste repetido indisponível",
    );
  }
  const grant = await tx.saasPromotionGrant.create({
    data: {
      organizationId: bound.organizationId,
      productId: bound.productId,
      offerVersionId: bound.offerVersionId,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
    },
    select: { id: true },
  });
  const trialClaim = await recordTrialClaims(
    tx,
    bound.productId,
    input.trialClaims,
    input.startsAt,
  );
  await tx.saasGrantEvent.create({
    data: {
      organizationId: bound.organizationId,
      productId: bound.productId,
      kind: "promotion_granted",
      payload: {
        offerVersionId: bound.offerVersionId,
        startsAt: input.startsAt.toISOString(),
        endsAt: input.endsAt.toISOString(),
        // Feature-074.2: promoção nova não liga fornecedor pago (SIJ). A
        // ponte lê esta marca; concessões antigas não a têm e mantêm o SIJ.
        paidProvidersBlocked: true,
        // Feature-076.3: "recorded" (o modo sem registro só existe em teste).
        // Nunca o digest.
        trialClaim,
      },
    },
  });
  return grant;
}

export async function assignSimulatedPackage(
  tx: Prisma.TransactionClient,
  input: {
    scope: AuthorizedOrganizationScope;
    productKey: SaasProductKey;
    packageCode: SaasPackageCode;
    standing: PaidStanding;
    periodEndsAt: Date | null;
    /** Quem concedeu (painel). Ausente nos testes e em fluxos sem autor. */
    actorId?: string;
    /** Motivo escrito da isenção (Feature-048.7). Nulo nas concessões antigas. */
    reason?: string;
  },
): Promise<{ id: string }> {
  const bound = await requireBinding(tx, input.scope, input.productKey);
  const assignment = await tx.saasPackageAssignment.create({
    data: {
      organizationId: bound.organizationId,
      productId: bound.productId,
      offerVersionId: bound.offerVersionId,
      packageCode: input.packageCode,
      standing: input.standing,
      periodEndsAt: input.periodEndsAt,
      simulated: true,
      reason: input.reason ?? null,
    },
    select: { id: true },
  });
  await tx.saasGrantEvent.create({
    data: {
      organizationId: bound.organizationId,
      productId: bound.productId,
      kind: "package_assigned",
      payload: {
        offerVersionId: bound.offerVersionId,
        packageCode: input.packageCode,
        standing: input.standing,
        simulated: true,
        ...(input.actorId ? { actorId: input.actorId } : {}),
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.periodEndsAt
          ? { periodEndsAt: input.periodEndsAt.toISOString() }
          : {}),
      },
    },
  });
  return assignment;
}

export async function grantAddon(
  tx: Prisma.TransactionClient,
  input: {
    scope: AuthorizedOrganizationScope;
    productKey: SaasProductKey;
    moduleKey: string;
    stack: "grant" | "add";
    metric: string | null;
    amount: number | null;
    standing: PaidStanding;
    periodEndsAt: Date | null;
    idempotencyKey: string;
    module: CatalogModule | null;
    /** Quem concedeu (painel). Ausente nos testes e em fluxos sem autor. */
    actorId?: string;
  },
): Promise<{ id: string }> {
  if (!input.idempotencyKey.trim()) {
    throw new SaasCatalogError("ADDON_INVALID", "idempotência ausente");
  }
  if (input.stack === "grant") {
    if (!input.module || input.module.key !== input.moduleKey) {
      throw new SaasCatalogError(
        "ADDON_INVALID",
        "concessão de módulo exige o snapshot desse módulo",
      );
    }
    if (input.metric !== null || input.amount !== null) {
      throw new SaasCatalogError(
        "ADDON_INVALID",
        "concessão de módulo não soma métrica",
      );
    }
  } else if (
    input.module !== null ||
    !input.metric ||
    input.amount === null ||
    input.amount <= 0
  ) {
    throw new SaasCatalogError(
      "ADDON_INVALID",
      "complemento exige métrica e quantidade",
    );
  }
  const bound = await requireBinding(tx, input.scope, input.productKey);
  const addon = await tx.saasAddonGrant.create({
    data: {
      organizationId: bound.organizationId,
      productId: bound.productId,
      offerVersionId: bound.offerVersionId,
      moduleKey: input.moduleKey,
      stack: input.stack,
      metric: input.metric,
      amount: input.amount,
      standing: input.standing,
      periodEndsAt: input.periodEndsAt,
      idempotencyKey: input.idempotencyKey,
      simulated: true,
      moduleSnapshot:
        input.module === null
          ? undefined
          : (input.module as unknown as Prisma.InputJsonValue),
    },
    select: { id: true },
  });
  await tx.saasGrantEvent.create({
    data: {
      organizationId: bound.organizationId,
      productId: bound.productId,
      kind: "addon_granted",
      payload: {
        offerVersionId: bound.offerVersionId,
        moduleKey: input.moduleKey,
        stack: input.stack,
        idempotencyKey: input.idempotencyKey,
        simulated: true,
        ...(input.actorId ? { actorId: input.actorId } : {}),
      },
    },
  });
  return addon;
}

/**
 * Cria a organização no Free permanente e concede a promoção da versão.
 *
 * Uma transação só. A data final sai da duração congelada no snapshot.
 * A mesma chave devolve a organização já criada e não abre outra promoção.
 * Não cria pacote, fatura, pagamento nem tenant.
 */
export async function provisionFreeOrganization(
  tx: Prisma.TransactionClient,
  input: {
    name: string;
    productKey: SaasProductKey;
    offerVersionId: string;
    idempotencyKey: string;
    now: Date;
    /** Feature-076.3: quem recebe o teste (ver `grantInitialPromotion`). */
    trialClaims: TrialClaimGate;
    /**
     * Feature-078: dias do convênio já validado, no lugar dos dias da política.
     * A política desligada continua mandando e a versão continua sendo o teto:
     * acima dele a concessão é recusada, nunca encurtada em silêncio.
     */
    agreementTrialDays?: number;
  },
): Promise<{
  organizationId: string;
  /**
   * Nulo quando a política do produto estava com o trial desligado, quando a
   * pessoa já tinha usado o teste do produto ou quando o registro contra
   * repetição está indisponível (076.3).
   */
  promotionId: string | null;
  created: boolean;
  /** 076.3: por que nasceu sem teste, se não foi a política. */
  trialSkipped: "already_used" | "unavailable" | null;
}> {
  const idempotencyKey = input.idempotencyKey.trim();
  if (!idempotencyKey) {
    throw new SaasCatalogError("SCOPE_MISMATCH", "idempotência ausente");
  }
  if (!(input.now instanceof Date) || Number.isNaN(input.now.getTime())) {
    throw new SaasCatalogError(
      "PROMOTION_WINDOW",
      "datas da promoção inválidas",
    );
  }

  const lockKey = `saas-provision:${idempotencyKey}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;

  const existing = await tx.saasProvision.findUnique({
    where: { idempotencyKey },
    include: { product: { select: { key: true, id: true } } },
  });
  if (existing) {
    if (
      existing.product.key !== input.productKey ||
      existing.offerVersionId !== input.offerVersionId
    ) {
      throw new SaasCatalogError(
        "SCOPE_MISMATCH",
        "idempotência já usada em outra concessão",
      );
    }
    const promotion = await tx.saasPromotionGrant.findUnique({
      where: {
        organizationId_productId: {
          organizationId: existing.organizationId,
          productId: existing.productId,
        },
      },
      select: { id: true },
    });
    if (!promotion) {
      // Concessão feita com o trial desligado: o evento de origem diz `trial: false`.
      const origin = await tx.saasGrantEvent.findFirst({
        where: {
          organizationId: existing.organizationId,
          productId: existing.productId,
          kind: "free_organization_provisioned",
        },
        select: { payload: true },
      });
      if ((origin?.payload as { trial?: unknown } | null)?.trial !== false) {
        throw new SaasCatalogError(
          "NOT_FOUND",
          "promoção da concessão ausente",
        );
      }
    }
    const packages = await tx.saasPackageAssignment.count({
      where: {
        organizationId: existing.organizationId,
        productId: existing.productId,
      },
    });
    if (packages > 0) {
      throw new SaasCatalogError(
        "SCOPE_MISMATCH",
        "concessão Free não pode ter pacote pago",
      );
    }
    return {
      organizationId: existing.organizationId,
      promotionId: promotion?.id ?? null,
      created: false,
      trialSkipped: null,
    };
  }

  const product = await tx.saasProduct.findUnique({
    where: { key: input.productKey },
    select: { id: true },
  });
  if (!product) {
    throw new SaasCatalogError("NOT_FOUND", "produto inexistente");
  }
  const version = await tx.saasOfferVersion.findFirst({
    where: { id: input.offerVersionId, productId: product.id },
  });
  if (!version?.limitsApproved || !version.publishedAt) {
    throw new SaasCatalogError(
      "LIMITS_NOT_APPROVED",
      "só uma versão publicada e aprovada pode ser concedida",
    );
  }
  const snapshot = parseOfferSnapshot(version.snapshot);
  // Política do produto (048.2): decide SE há trial e QUANTOS dias, na hora.
  const policy = await resolveTrialPolicy(tx, product.id, input.now);
  if (policy.enabled && !snapshot.promotion) {
    throw new SaasCatalogError(
      "PROMOTION_WINDOW",
      "a versão concedida não tem promoção",
    );
  }
  const versionDays = snapshot.promotion?.durationDays ?? 0;
  if (
    input.agreementTrialDays !== undefined &&
    input.agreementTrialDays > versionDays
  ) {
    throw new SaasCatalogError(
      "PROMOTION_WINDOW",
      "os dias do convênio passam da duração da versão concedida",
    );
  }
  const policyDays = effectiveTrialDays(
    input.agreementTrialDays !== undefined
      ? { ...policy, durationDays: input.agreementTrialDays }
      : policy,
    versionDays,
  );
  // Feature-076.3: quem já usou o teste do produto, ou com o registro contra
  // repetição indisponível (sem segredo ou sem backfill), recebe a organização
  // sem teste, pelo mesmo caminho do teste desligado (`trial: false`): a
  // compra do plano segue. O lock do produto tomado aqui vale até o commit.
  const decision =
    policyDays > 0
      ? await trialDecision(tx, product.id, input.trialClaims, input.now)
      : "grant";
  const trialSkipped = decision === "grant" ? null : decision;
  const trialDays = trialSkipped ? 0 : policyDays;
  const startsAt = input.now;
  const endsAt = new Date(startsAt.getTime() + trialDays * PROMOTION_DAY_MS);
  if (trialDays > 0) assertTrialWindow(startsAt, endsAt, trialDays);

  const organization = await insertOrganization(tx, input.name);
  await tx.saasProvision.create({
    data: {
      idempotencyKey,
      organizationId: organization.id,
      productId: product.id,
      offerVersionId: version.id,
    },
  });
  const scope = AuthorizedOrganizationScope.fromLoadedRow(organization);
  await bindOrganizationProduct(tx, {
    scope,
    productKey: input.productKey,
    offerVersionId: version.id,
  });
  const promotion =
    trialDays > 0
      ? await grantInitialPromotion(tx, {
          scope,
          productKey: input.productKey,
          startsAt,
          endsAt,
          allowShorter: true,
          trialClaims: input.trialClaims,
        })
      : null;
  await tx.saasGrantEvent.create({
    data: {
      organizationId: organization.id,
      productId: product.id,
      kind: "free_organization_provisioned",
      payload: {
        offerVersionId: version.id,
        idempotencyKey,
        trial: trialDays > 0,
        // 076.3: sem teste por uso anterior ou registro indisponível (não é
        // a política).
        ...(trialSkipped ? { trialSkipped } : {}),
        ...(trialDays > 0
          ? {
              startsAt: startsAt.toISOString(),
              endsAt: endsAt.toISOString(),
              trialDays,
            }
          : {}),
        packageCode: "free",
      },
    },
  });
  return {
    organizationId: organization.id,
    promotionId: promotion?.id ?? null,
    created: true,
    trialSkipped,
  };
}

/**
 * Monta o snapshot da organização autorizada e calcula o direito.
 * Não aceita outro id além do escopo. Não grava nada.
 */
export async function loadEffectiveRights(
  db: Db,
  scope: AuthorizedOrganizationScope,
  productKey: SaasProductKey,
  options: {
    now: Date;
    usage?: EffectiveRightsInput["usage"];
    technicalFlags?: EffectiveRightsInput["technicalFlags"];
  },
): Promise<EffectiveRights> {
  const binding = await requireBinding(db, scope, productKey);
  // D32: o direito é o da cobrança paga que cobre `now`, não o do último
  // pagamento. Pagamento antecipado não muda a versão nem o pacote do período
  // vigente; a versão de destino vale a partir do `periodStart`, mesmo que
  // ninguém tenha persistido a troca ainda (nenhum cron exato é necessário).
  const coverage = await loadCoverage(db, binding, options.now);
  const bound = coverage.override
    ? {
        ...binding,
        offerVersionId: coverage.override.id,
        offerVersion: coverage.override,
      }
    : binding;
  if (!bound.offerVersion.limitsApproved || !bound.offerVersion.publishedAt) {
    throw new SaasCatalogError(
      "LIMITS_NOT_APPROVED",
      "versão concedida não está publicada",
    );
  }
  const snapshot = parseOfferSnapshot(bound.offerVersion.snapshot);
  const promotionRow = await db.saasPromotionGrant.findUnique({
    where: {
      organizationId_productId: {
        organizationId: bound.organizationId,
        productId: bound.productId,
      },
    },
  });
  const promotion: PromotionGrant | null =
    promotionRow && promotionRow.offerVersionId === bound.offerVersionId
      ? {
          organizationId: bound.organizationId,
          productKey,
          offerVersionId: bound.offerVersionId,
          startsAt: promotionRow.startsAt,
          endsAt: promotionRow.endsAt,
        }
      : null;

  const packageRows = await db.saasPackageAssignment.findMany({
    where: {
      organizationId: bound.organizationId,
      productId: bound.productId,
      offerVersionId: bound.offerVersionId,
    },
    orderBy: { createdAt: "desc" },
  });
  // Bug-042: isenção (pacote concedido) com prazo vencido não vale, mesmo que o
  // job ainda não tenha gravado o encerramento. O relógio manda.
  const packages = packageRows.map((row) =>
    row.simulated &&
    row.periodEndsAt !== null &&
    row.periodEndsAt.getTime() <= options.now.getTime()
      ? { ...row, standing: "ended" as const }
      : row,
  );
  const inForce = packages.filter((row) => IN_FORCE.includes(row.standing));
  if (inForce.length > 1) {
    throw new SaasCatalogError(
      "SCOPE_MISMATCH",
      "mais de um pacote em vigor para a organização",
    );
  }
  const chosen = inForce[0] ?? packages[0] ?? null;
  if (chosen && !chosen.simulated) {
    throw new SaasCatalogError(
      "SCOPE_MISMATCH",
      "pacote não simulado está fora desta fase",
    );
  }
  const simulatedPackage: PackageSubscription | null = chosen
    ? {
        organizationId: bound.organizationId,
        productKey,
        offerVersionId: bound.offerVersionId,
        packageCode: chosen.packageCode,
        standing: chosen.standing,
        periodEndsAt: chosen.periodEndsAt,
      }
    : null;

  // Assinatura real (Feature-015): só linha financeira gravada vale, e o
  // estado efetivo segue o relógio, não só o que o job já gravou.
  const subscription = await loadSubscriptionProjection(
    db,
    bound,
    productKey,
    options.now,
    coverage,
  );
  if (subscription.paidPackage && inForce.length > 0) {
    throw new SaasCatalogError(
      "SCOPE_MISMATCH",
      "assinatura real e pacote simulado ao mesmo tempo",
    );
  }
  const paidPackage = subscription.paidPackage ?? simulatedPackage;

  const addonRows = await db.saasAddonGrant.findMany({
    where: {
      organizationId: bound.organizationId,
      productId: bound.productId,
      offerVersionId: bound.offerVersionId,
    },
  });
  const simulatedAddons: AddonGrant[] = addonRows.map((row) => {
    if (!row.simulated) {
      throw new SaasCatalogError(
        "SCOPE_MISMATCH",
        "complemento não simulado está fora desta fase",
      );
    }
    return {
      organizationId: bound.organizationId,
      productKey,
      offerVersionId: bound.offerVersionId,
      moduleKey: row.moduleKey,
      stack: row.stack,
      metric: row.metric,
      amount: row.amount,
      standing: row.standing,
      periodEndsAt: row.periodEndsAt,
      module:
        row.stack === "grant" ? parseCatalogModule(row.moduleSnapshot) : null,
    };
  });
  // Complementos reais (Feature-015.5): só ativos e pagos, sobre assinatura real.
  const addons = [
    ...simulatedAddons,
    ...(await loadContractedAddons(
      db,
      bound,
      productKey,
      snapshot,
      subscription.paidPackage,
      options.now,
      subscription.liveSubscriptionId,
    )),
  ];
  const legacyModules = await loadLegacyModules(
    db,
    bound,
    options.now,
    coverage.transitionId,
  );

  return resolveEffectiveRights({
    organizationId: bound.organizationId,
    productKey,
    offer: {
      id: bound.offerVersionId,
      productKey,
      limitsApproved: true,
      packages: snapshot.packages,
      promotion: snapshot.promotion,
      pricing: snapshot.pricing,
    },
    promotion,
    paidPackage,
    addons,
    usage: options.usage ?? {},
    technicalFlags: options.technicalFlags,
    promotionForfeited: subscription.promotionForfeited,
    endedPaidPackage: subscription.endedPackage,
    legacyModules,
    now: options.now,
  });
}

const PAID_CHARGE_STATUSES = [
  "paid",
  "partially_refunded",
  "charged_back",
  "refunded",
] as const;

interface Coverage {
  sub: { id: string } | null;
  /** Cobrança paga cujo período contém `now`. */
  cover: {
    id: string;
    offerVersionId: string;
    packageCode: SaasPackageCode;
    periodStart: Date;
    periodEnd: Date;
  } | null;
  /** Versão de destino que já vale, explicada por uma transição agendada. */
  override: Awaited<
    ReturnType<PrismaClient["saasOfferVersion"]["findUniqueOrThrow"]>
  > | null;
  transitionId: string | null;
}

async function loadCoverage(
  db: Db,
  binding: {
    organizationId: string;
    productId: string;
    offerVersionId: string;
  },
  now: Date,
): Promise<Coverage> {
  const sub = await db.saasSubscription.findFirst({
    where: {
      organizationId: binding.organizationId,
      productId: binding.productId,
      status: { notIn: ["ended", "refunded", "abandoned"] },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (!sub)
    return { sub: null, cover: null, override: null, transitionId: null };
  const cover = await db.saasCharge.findFirst({
    where: {
      subscriptionId: sub.id,
      status: { in: [...PAID_CHARGE_STATUSES] },
      periodStart: { lte: now },
      periodEnd: { gt: now },
    },
    orderBy: { periodStart: "desc" },
    select: {
      id: true,
      offerVersionId: true,
      packageCode: true,
      periodStart: true,
      periodEnd: true,
    },
  });
  if (!cover || cover.offerVersionId === binding.offerVersionId) {
    return { sub, cover, override: null, transitionId: null };
  }
  // A cobrança paga que cobre `now` está em outra versão: só vale se uma
  // transição AGENDADA a explica (origem = versão vinculada, destino = a dela).
  const transition = await db.saasVersionTransition.findFirst({
    where: {
      subscriptionId: sub.id,
      chargeId: cover.id,
      status: "scheduled",
      fromVersionId: binding.offerVersionId,
      toVersionId: cover.offerVersionId,
    },
    include: { toVersion: true },
  });
  return {
    sub,
    cover,
    override: transition?.toVersion ?? null,
    transitionId: transition?.id ?? null,
  };
}

/**
 * D2 entre versões: módulos que saíram da oferta numa transição aplicada (ou
 * que já valem pela cobrança paga do destino) ficam em leitura e exportação.
 * A definição vem da versão de ORIGEM da transição; nada é apagado.
 */
async function loadLegacyModules(
  db: Db,
  bound: { organizationId: string; productId: string },
  now: Date,
  dueTransitionId: string | null,
): Promise<CatalogModule[]> {
  const rows = await db.saasVersionTransition.findMany({
    where: {
      organizationId: bound.organizationId,
      productId: bound.productId,
      OR: [
        { status: "applied", effectiveAt: { lte: now } },
        { status: "applied", effectiveAt: null, appliedAt: { lte: now } },
        ...(dueTransitionId ? [{ id: dueTransitionId }] : []),
      ],
    },
    include: { fromVersion: { select: { snapshot: true } } },
    orderBy: { createdAt: "asc" },
  });
  const out = new Map<string, CatalogModule>();
  for (const row of rows) {
    const keys = (row.plan as { legacyModules?: unknown } | null)
      ?.legacyModules;
    if (!Array.isArray(keys) || keys.length === 0) continue;
    const snapshot = parseOfferSnapshot(row.fromVersion.snapshot);
    const pool = [
      ...snapshot.packages.premium,
      ...snapshot.packages.plus,
      ...snapshot.packages.free,
    ];
    for (const key of keys) {
      if (typeof key !== "string") continue;
      const found = pool.find((module) => module.key === key);
      if (found) out.set(key, found);
    }
  }
  return [...out.values()];
}

/**
 * Complementos contratados na assinatura real. Só valem os `active` (o banco só
 * ativa com cobrança paga que traz a linha) e `removal_scheduled` (seguem até o
 * fim do período pago), enquanto o pacote opera e é compatível. Leitura apenas.
 */
async function loadContractedAddons(
  db: Db,
  bound: { organizationId: string; productId: string; offerVersionId: string },
  productKey: SaasProductKey,
  snapshot: OfferSnapshot,
  paidPackage: PackageSubscription | null,
  now: Date,
  subscriptionId: string | null,
): Promise<AddonGrant[]> {
  if (!paidPackage || !subscriptionId) return [];
  // Em leitura ou suspensão não há crescimento: os complementos param junto.
  if (
    !["active", "past_due", "cancel_at_period_end"].includes(
      paidPackage.standing,
    )
  ) {
    return [];
  }
  // O complemento pertence à ASSINATURA viva (a que sustenta o pacote que opera),
  // não à versão do vínculo: a linha é congelada na versão em que nasceu e uma
  // transição legítima de versão não pode fazer o complemento pago sumir.
  // Cobertura (D32): só conta depois de `startedAt` (início do período pago) e,
  // se já terminou por pagamento antecipado, até `endsAt`. Histórico não soma.
  const rows = await db.saasSubscriptionAddon.findMany({
    where: {
      subscriptionId,
      organizationId: bound.organizationId,
      productId: bound.productId,
      startedAt: { lte: now },
      OR: [
        { status: { in: ["active", "removal_scheduled"] } },
        { status: "ended", endsAt: { gt: now } },
      ],
    },
  });
  const grants: AddonGrant[] = [];
  for (const row of rows) {
    const offer = snapshot.pricing?.addons?.[row.addonKey];
    if (!offer || !offer.packages.includes(paidPackage.packageCode)) continue;
    grants.push({
      organizationId: bound.organizationId,
      productKey,
      offerVersionId: bound.offerVersionId,
      moduleKey: offer.moduleKey,
      stack: offer.stack,
      metric: offer.metric ?? null,
      amount: offer.amount ?? null,
      standing: paidPackage.standing,
      periodEndsAt: paidPackage.periodEndsAt,
      module: offer.stack === "grant" ? (offer.module ?? null) : null,
    });
  }
  return grants;
}

/** Assinaturas da organização nesta versão: a viva manda; o histórico dá D2/D25. */
async function loadSubscriptionProjection(
  db: Db,
  bound: { organizationId: string; productId: string; offerVersionId: string },
  productKey: SaasProductKey,
  now: Date,
  coverage: Coverage,
): Promise<SubscriptionProjection & { liveSubscriptionId: string | null }> {
  // O histórico (D25, D2) é da organização e do produto, em qualquer versão da
  // oferta: uma troca de versão não pode apagar o que já foi pago. Já o direito
  // vigente só vem de assinatura da versão vinculada (abaixo).
  const rows = await db.saasSubscription.findMany({
    where: {
      organizationId: bound.organizationId,
      productId: bound.productId,
    },
    orderBy: { createdAt: "desc" },
  });
  const toRow = (row: (typeof rows)[number]): SubscriptionRow => ({
    organizationId: row.organizationId,
    offerVersionId: row.offerVersionId,
    status: row.status,
    suspensionReason: row.suspensionReason,
    packageCode: row.packageCode,
    pendingPackageCode: row.pendingPackageCode,
    currentPeriodStart: row.currentPeriodStart,
    currentPeriodEnd: row.currentPeriodEnd,
  });
  const liveRow = rows.find((row) => !isTerminal(row.status));
  // A versão da assinatura viva é a vinculada; a única exceção é o período em
  // que uma transição agendada já vale pela cobrança de destino paga (D32).
  const explained =
    coverage.override !== null &&
    coverage.override.id === bound.offerVersionId &&
    coverage.sub?.id === liveRow?.id;
  if (
    liveRow &&
    liveRow.offerVersionId !== bound.offerVersionId &&
    !explained
  ) {
    // Estado que nenhum fluxo cria: falha fechada, sem conceder direito de
    // uma versão que não é a vinculada à organização.
    throw new SaasCatalogError(
      "SCOPE_MISMATCH",
      "assinatura viva em versão diferente da vinculada",
    );
  }
  // Só vale linha financeira confiável: período vigente coberto por cobrança
  // paga (o banco também exige isso). Sem ela, a assinatura não concede nada.
  const trusted =
    liveRow &&
    (NEVER_PAID_STATUSES.includes(liveRow.status) ||
      (liveRow.currentPeriodStart !== null &&
        liveRow.currentPeriodEnd !== null &&
        (await db.saasCharge.count({
          where: {
            subscriptionId: liveRow.id,
            periodStart: liveRow.currentPeriodStart,
            periodEnd: liveRow.currentPeriodEnd,
            status: {
              in: ["paid", "partially_refunded", "charged_back", "refunded"],
            },
          },
        })) > 0))
      ? liveRow
      : undefined;
  const live = trusted;
  // D32: pagamento antecipado rola o período gravado, mas o pacote que vale
  // agora é o da cobrança paga que cobre `now`.
  const cover = coverage.cover;
  const effective =
    live &&
    cover &&
    coverage.sub?.id === live.id &&
    (cover.packageCode !== live.packageCode ||
      cover.periodStart.getTime() !== live.currentPeriodStart?.getTime())
      ? {
          ...live,
          packageCode: cover.packageCode,
          currentPeriodStart: cover.periodStart,
          currentPeriodEnd: cover.periodEnd,
          pendingPackageCode: null,
        }
      : live;
  // O direito é da versão que vale agora (a vinculada, ou a de destino já
  // vigente pela cobrança paga): é contra ela que o resolvedor confere o escopo.
  const projected = projectSubscription(
    effective
      ? { ...toRow(effective), offerVersionId: bound.offerVersionId }
      : null,
    productKey,
    now,
  );
  // Histórico: a promoção só deixa de valer com ativação paga (D25), e o
  // último pacote que terminou continua em leitura e exportação (D2).
  const everPaid = rows.some(
    (row) => !NEVER_PAID_STATUSES.includes(row.status),
  );
  const lastEnded = rows.find((row) =>
    ["ended", "refunded"].includes(row.status),
  );
  // D2 no downgrade: quem já pagou Premium e hoje opera menos continua lendo
  // e exportando o que era só do Premium.
  const paidPremium = await db.saasCharge.count({
    where: {
      organizationId: bound.organizationId,
      packageCode: "premium",
      status: {
        in: ["paid", "refunded", "partially_refunded", "charged_back"],
      },
      // D32: cobrança paga antes do `periodStart` ainda não é direito exercido.
      periodStart: { lte: now },
      subscription: { productId: bound.productId },
    },
  });
  const operating = projected.paidPackage?.packageCode ?? null;
  const ended =
    operating === "premium"
      ? null
      : paidPremium > 0
        ? "premium"
        : (projected.endedPackage ??
          (projected.paidPackage ? null : (lastEnded?.packageCode ?? null)));
  return {
    paidPackage: projected.paidPackage,
    promotionForfeited: projected.promotionForfeited || everPaid,
    endedPackage: ended,
    liveSubscriptionId: projected.paidPackage ? (live?.id ?? null) : null,
  };
}

async function requireBinding(
  db: Db,
  scope: AuthorizedOrganizationScope,
  productKey: SaasProductKey,
) {
  const binding = await db.saasOrganizationProduct.findFirst({
    where: {
      organizationId: scope.organizationId,
      product: { key: productKey },
    },
    include: { product: true, offerVersion: true },
  });
  if (!binding) {
    throw new SaasCatalogError(
      "NOT_FOUND",
      "organização sem este produto concedido",
    );
  }
  if (binding.organizationId !== scope.organizationId) {
    throw new SaasCatalogError("SCOPE_MISMATCH", "organização divergente");
  }
  asProductKey(binding.product.key);
  if (binding.product.key !== productKey) {
    throw new SaasCatalogError("SCOPE_MISMATCH", "produto divergente");
  }
  return binding;
}

function publishedVersion(version: {
  limitsApproved: boolean;
  publishedAt: Date | null;
}): boolean {
  return version.limitsApproved && version.publishedAt !== null;
}

/** Catálogo gravado. Não devolve o snapshot comercial. */
export async function listCatalog(db: Db): Promise<SaasAdminCatalog> {
  const products = await db.saasProduct.findMany({
    orderBy: { key: "asc" },
    select: {
      key: true,
      name: true,
      modules: {
        orderBy: { key: "asc" },
        select: { key: true, name: true },
      },
      versions: {
        orderBy: { versionNumber: "asc" },
        select: {
          id: true,
          versionNumber: true,
          limitsApproved: true,
          publishedAt: true,
        },
      },
    },
  });
  return {
    products: products.map((product) => ({
      key: product.key,
      name: product.name,
      modules: product.modules,
      versions: product.versions.map((version) => ({
        id: version.id,
        versionNumber: version.versionNumber,
        limitsApproved: version.limitsApproved,
        publishedAt: version.publishedAt?.toISOString() ?? null,
        published: publishedVersion(version),
      })),
    })),
  };
}

/** Isenção em vigor do produto (pacote concedido sem cobrança, ainda válido). */
function exemptionOf(
  assignments: { productId: string; periodEndsAt: Date | null }[],
  productId: string,
  now: Date,
): { exempt: boolean; exemptEndsAt: string | null } {
  const row = assignments.find(
    (a) =>
      a.productId === productId &&
      (a.periodEndsAt === null || a.periodEndsAt > now),
  );
  return {
    exempt: Boolean(row),
    exemptEndsAt: row?.periodEndsAt?.toISOString() ?? null,
  };
}

/** Lista organizações com a versão concedida e o fim da promoção gravada. */
export async function listOrganizations(
  db: Db,
  query: {
    page: number;
    pageSize: number;
    q?: string;
    product?: SaasProductKey;
  },
): Promise<SaasAdminOrganizationList> {
  const where: Prisma.SaasOrganizationWhereInput = {};
  if (query.q) {
    where.name = { contains: query.q, mode: "insensitive" };
  }
  if (query.product) {
    where.products = { some: { product: { key: query.product } } };
  }
  const [total, rows] = await Promise.all([
    db.saasOrganization.count({ where }),
    db.saasOrganization.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        name: true,
        createdAt: true,
        products: {
          orderBy: { createdAt: "asc" },
          select: {
            productId: true,
            product: { select: { key: true, name: true } },
            offerVersion: {
              select: {
                versionNumber: true,
                limitsApproved: true,
                publishedAt: true,
              },
            },
          },
        },
        promotions: {
          orderBy: { endsAt: "desc" },
          select: { productId: true, endsAt: true },
        },
        packageAssignments: {
          where: { simulated: true, standing: "active" },
          select: { productId: true, periodEndsAt: true },
        },
      },
    }),
  ]);
  const now = new Date();
  return {
    page: query.page,
    pageSize: query.pageSize,
    total,
    items: rows.map((row) => ({
      id: row.id,
      name: row.name,
      createdAt: row.createdAt.toISOString(),
      products: row.products.map((binding) => ({
        key: binding.product.key,
        name: binding.product.name,
        versionNumber: binding.offerVersion.versionNumber,
        published: publishedVersion(binding.offerVersion),
        promotionEndsAt:
          row.promotions
            .find((promotion) => promotion.productId === binding.productId)
            ?.endsAt.toISOString() ?? null,
        ...exemptionOf(row.packageAssignments, binding.productId, now),
      })),
    })),
  };
}

/**
 * Detalhe administrativo. O direito usa o relógio do servidor.
 * Pacote ou avulso fora desta fase não derruba a página: o código fica em
 * `rightsBlocked` e o restante da organização continua visível.
 */
export async function getOrganizationAdminView(
  db: Db,
  organizationId: string,
  now: Date,
): Promise<SaasAdminOrganizationDetail> {
  const org = await db.saasOrganization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true, createdAt: true },
  });
  if (!org) {
    throw new SaasCatalogError("NOT_FOUND", "organização inexistente");
  }
  const [bindings, promotions, packages, addons] = await Promise.all([
    db.saasOrganizationProduct.findMany({
      where: { organizationId: org.id },
      orderBy: { createdAt: "asc" },
      select: {
        productId: true,
        product: { select: { key: true, name: true } },
        offerVersion: {
          select: {
            id: true,
            versionNumber: true,
            limitsApproved: true,
            publishedAt: true,
          },
        },
      },
    }),
    db.saasPromotionGrant.findMany({
      where: { organizationId: org.id },
      orderBy: { startsAt: "asc" },
      select: { productId: true, startsAt: true, endsAt: true },
    }),
    db.saasPackageAssignment.findMany({
      where: { organizationId: org.id },
      orderBy: { createdAt: "asc" },
      select: {
        productId: true,
        packageCode: true,
        standing: true,
        periodEndsAt: true,
        simulated: true,
      },
    }),
    db.saasAddonGrant.findMany({
      where: { organizationId: org.id },
      orderBy: { createdAt: "asc" },
      select: {
        productId: true,
        moduleKey: true,
        stack: true,
        standing: true,
        simulated: true,
      },
    }),
  ]);
  const scope = AuthorizedOrganizationScope.fromLoadedRow(org);
  const products: SaasAdminOrganizationDetail["products"] = [];
  for (const binding of bindings) {
    const productKey = asProductKey(binding.product.key);
    let rights: EffectiveRights | null = null;
    let rightsBlocked: string | null = null;
    try {
      rights = await loadEffectiveRights(db, scope, productKey, {
        usage: {},
        now,
      });
    } catch (error) {
      if (!(error instanceof SaasCatalogError)) throw error;
      rightsBlocked = error.code;
    }
    products.push({
      key: productKey,
      name: binding.product.name,
      offerVersion: {
        id: binding.offerVersion.id,
        versionNumber: binding.offerVersion.versionNumber,
        limitsApproved: binding.offerVersion.limitsApproved,
        publishedAt: binding.offerVersion.publishedAt?.toISOString() ?? null,
        published: publishedVersion(binding.offerVersion),
      },
      promotions: promotions
        .filter((promotion) => promotion.productId === binding.productId)
        .map((promotion) => ({
          startsAt: promotion.startsAt.toISOString(),
          endsAt: promotion.endsAt.toISOString(),
        })),
      packages: packages
        .filter((row) => row.productId === binding.productId)
        .map((row) => ({
          packageCode: row.packageCode,
          standing: row.standing,
          periodEndsAt: row.periodEndsAt?.toISOString() ?? null,
          simulated: row.simulated,
        })),
      addons: addons
        .filter((row) => row.productId === binding.productId)
        .map((row) => ({
          moduleKey: row.moduleKey,
          stack: row.stack,
          standing: row.standing,
          simulated: row.simulated,
        })),
      rights,
      rightsBlocked,
    });
  }
  return {
    id: org.id,
    name: org.name,
    createdAt: org.createdAt.toISOString(),
    calculatedAt: now.toISOString(),
    products,
  };
}
