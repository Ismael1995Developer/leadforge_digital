/**
 * Ponte LeadForge → Legispro (Feature-024.9): quem assinou o `erp_juridico`
 * ganha o escritório no Legispro com os módulos do pacote que PODE OPERAR agora.
 *
 * Idempotente (o Legispro também é): o job roda de tempos em tempos e converge
 * módulos depois de pagamento, upgrade, vencimento ou fim de promoção. Efeito
 * colateral externo — nunca derruba a ação principal: falha vira contagem no
 * resultado e linha na trilha (`logCommercialEvent`), e a próxima rodada repete.
 */

import { loadProductAccess } from "../saas-billing/access";
import { prisma } from "@backend/lib/prisma";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { AuthorizedOrganizationScope } from "@backend/lib/saas-catalog/scope";
import type { SaasPackageCode } from "@backend/lib/saas-catalog/types";
import { organizationTenantSlug } from "@backend/lib/saas-signup/organization-tenant";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import {
  fetchLegisproFacts,
  provisionLegisproTenant,
  readBridgeConfig,
  type BridgeConfig,
  type BridgeResult,
} from "./client";
import {
  SIJ_CATALOG_KEY,
  legacySijApplies,
  promotionBlocksPaidProviders,
  withoutPromotionPaidProviders,
  legisproCommercialMode,
  legisproLimitsFromRights,
  legisproModulesFromRights,
  offerKnowsModule,
  type LegisproLimits,
} from "./modules";
import { parseOfferSnapshot } from "@backend/lib/saas-catalog/publication";
import {
  loadBridgeTrialEnd,
  recordOfficeReady,
} from "@backend/lib/saas-signup/trial-office";
import { legisproWelcomePlan, type WelcomePlan } from "./welcome-plan";
import { prismaRevisionStore, stateHash, type RevisionStore } from "./revision";
import { loadConfirmedHiring, type LegisproHiring } from "./hiring";
import { notifyLegisproSync } from "../saas-notifications/events";

export type OrganizationSyncOutcome =
  | {
      kind: "synced";
      ownerCreated: boolean;
      /** Feature-035/036: o LegisPro informou se o e-mail de acesso saiu. */
      ownerEmailSent: boolean | null;
    }
  | { kind: "skipped"; reason: "bridge_off" | "no_product" | "no_owner" }
  | { kind: "failed"; reason: string };

export interface SyncDeps {
  config: BridgeConfig | null;
  now: Date;
  /** Relógio do cálculo do estado, lido dentro da trava da revisão. */
  clock: () => Date;
  push: typeof provisionLegisproTenant;
  /** Fatos de uso (Feature-052.1); nunca lança. */
  pullFacts: typeof fetchLegisproFacts;
  /**
   * A5.6: calcula o estado e numera a revisão (`syncedAt`) sob a mesma trava
   * da organização. Ver `revision.ts`.
   */
  revisions: RevisionStore;
  /**
   * Contratação confirmada vigente (ponte → Guia Inteligente do LegisPro).
   * Falha vira "sem hiring nesta rodada": o resto do sync segue e a próxima
   * rodada repete.
   */
  loadHiring: (organizationId: string) => Promise<LegisproHiring | null>;
  /** Plano e oferta do boas-vindas (Feature-037); nunca lança. */
  welcomePlan: (
    organizationId: string,
    packageCode: SaasPackageCode | undefined,
  ) => Promise<WelcomePlan | null>;
}

function defaultDeps(fixedNow?: Date): SyncDeps {
  return {
    config: readBridgeConfig(),
    now: new Date(),
    clock: fixedNow ? () => fixedNow : () => new Date(),
    push: provisionLegisproTenant,
    pullFacts: fetchLegisproFacts,
    revisions: prismaRevisionStore(prisma),
    loadHiring: (organizationId) => loadConfirmedHiring(prisma, organizationId),
    welcomePlan: (organizationId, packageCode) =>
      packageCode
        ? legisproWelcomePlan(prisma, { organizationId, packageCode })
        : Promise.resolve(null),
  };
}

async function trail(message: string): Promise<void> {
  await logCommercialEvent({
    tenantId: AGENCY_CRM_TENANT_ID,
    space: AGENCY_CRM_SPACE,
    type: "saas.legispro_sync",
    message,
  });
}

function describe(result: BridgeResult): string {
  if (result.kind === "rejected") return `${result.status}:${result.error}`;
  if (result.kind === "unreachable") return "unreachable";
  return "ok";
}

/**
 * Feature-052.1: guarda a foto dos fatos de uso do escritório. Efeito
 * secundário: qualquer falha (LegisPro antigo, fora do ar, corpo inválido) é
 * ignorada e o snapshot anterior fica como está.
 */
async function captureUsageSnapshot(
  organizationId: string,
  deps: SyncDeps,
): Promise<void> {
  try {
    if (!deps.config) return;
    const r = await deps.pullFacts(
      deps.config,
      organizationTenantSlug(organizationId),
    );
    if (r.kind !== "ok") return;
    await prisma.saasProductUsageSnapshot.upsert({
      where: {
        organizationId_productKey: {
          organizationId,
          productKey: "erp_juridico",
        },
      },
      create: {
        organizationId,
        productKey: "erp_juridico",
        facts: r.facts as unknown as object,
        capturedAt: deps.now,
      },
      update: { facts: r.facts as unknown as object, capturedAt: deps.now },
    });
  } catch {
    // não derruba o sync
  }
}

export async function syncOrganizationToLegispro(
  organizationId: string,
  overrides: Partial<SyncDeps> = {},
): Promise<OrganizationSyncOutcome> {
  const deps = { ...defaultDeps(overrides.now), ...overrides };
  if (!deps.config) return { kind: "skipped", reason: "bridge_off" };

  const org = await prisma.saasOrganization.findUnique({
    where: { id: organizationId },
    select: {
      id: true,
      name: true,
      tenantId: true,
      products: {
        where: { product: { key: "erp_juridico" } },
        select: { id: true },
        take: 1,
      },
    },
  });
  if (!org || org.products.length === 0) {
    return { kind: "skipped", reason: "no_product" };
  }

  // O titular é o dono ATIVO do tenant da organização no LeadForge.
  const owner = org.tenantId
    ? await prisma.tenantMembership.findFirst({
        where: {
          tenantId: org.tenantId,
          role: "owner",
          active: true,
          user: { active: true },
        },
        select: {
          user: {
            select: {
              name: true,
              email: true,
              hasPassword: true,
              birthDate: true,
              adultDeclaredAt: true,
              adultDeclarationVersion: true,
            },
          },
        },
      })
    : null;
  if (!owner) return { kind: "skipped", reason: "no_owner" };

  type Computed = {
    modules: string[];
    limits: LegisproLimits;
    mode: "normal" | "read_only";
    // Nulo = não deu para calcular agora: o sync segue sem mexer no acesso.
    access: "active" | "awaiting_payment" | "suspended_refund" | null;
    packageCode: SaasPackageCode | undefined;
    /** Feature-074.3d: fim do teste (ISO) para quem nunca pagou; senão nulo. */
    trialEndsAt: string | null;
  };
  let computed: Computed;
  let revisionAt: Date;
  try {
    // A5.6: o estado é lido e a revisão numerada sob a mesma trava; a ordem das
    // revisões é a ordem das leituras, não a do relógio de quem começou antes.
    const out = await deps.revisions.withRevision(
      org.id,
      deps.clock,
      async (tx, now) => {
        const rights = await loadEffectiveRights(
          tx,
          AuthorizedOrganizationScope.fromLoadedRow(org),
          "erp_juridico",
          { now },
        );
        // Feature-043: versão anterior ao SIJ por plano mantém o SIJ do Plus,
        // Premium e promoção (antes ele valia para todos).
        const version = await tx.saasOfferVersion.findUnique({
          where: { id: rights.offerVersionId },
          select: { snapshot: true },
        });
        const versionKnowsSij = version
          ? offerKnowsModule(
              parseOfferSnapshot(version.snapshot),
              SIJ_CATALOG_KEY,
            )
          : true;
        // Feature-074.2: a promoção gravada com o fornecedor pago bloqueado
        // (todas as novas) não leva o SIJ, nem pelo módulo da promoção nem
        // pela regra legada. Pacote pago e extra contratado seguem valendo.
        const promotionEvent = await tx.saasGrantEvent.findFirst({
          where: {
            organizationId: org.id,
            product: { key: "erp_juridico" },
            kind: "promotion_granted",
          },
          orderBy: { createdAt: "desc" },
          select: { payload: true },
        });
        const paidProvidersBlocked = promotionBlocksPaidProviders(
          promotionEvent?.payload,
        );
        const bridgeRights = paidProvidersBlocked
          ? withoutPromotionPaidProviders(rights)
          : rights;
        const modules = legisproModulesFromRights(bridgeRights, {
          legacySij: legacySijApplies({
            versionKnowsSij,
            rights,
            promotionPaidProvidersBlocked: paidProvidersBlocked,
          }),
        });
        const limits = legisproLimitsFromRights(bridgeRights, {
          sijLimits: process.env.LEGISPRO_SEND_SIJ_LIMITS?.trim() === "1",
        });
        const mode = legisproCommercialMode(rights);
        const access = await loadProductAccess(
          tx,
          org.id,
          "erp_juridico",
          now,
        ).catch(() => null);
        // Não entra no hash: muda junto com acesso/módulos (pagamento) e a
        // ponte envia o estado completo a cada rodada.
        const trialEndsAt = await loadBridgeTrialEnd(tx, org.id).catch(
          () => null,
        );
        return {
          hash: stateHash({ modules, limits, mode, access }),
          value: {
            modules,
            limits,
            mode,
            access,
            trialEndsAt,
            packageCode: rights.packageCode,
          } satisfies Computed,
        };
      },
    );
    computed = out.value;
    revisionAt = out.revisionAt;
  } catch (error) {
    // Oferta sem versão publicada etc.: não dá para saber os módulos; não
    // mexe no Legispro (nem concede, nem retira) e tenta de novo depois.
    const reason = error instanceof Error ? error.message : "rights_error";
    await trail(`Ponte Legispro: direitos indisponíveis (${reason}).`);
    await notifyLegisproSync(prisma, {
      organizationId,
      outcome: "failed",
      now: deps.now,
    });
    return { kind: "failed", reason: "rights_unavailable" };
  }
  const { modules, limits, mode, access, packageCode, trialEndsAt } = computed;

  // Só com acesso ativo e pagamento confirmado: regularização de pagamento,
  // renovação e upgrade mantêm a mesma assinatura, logo o mesmo `hiring.id`.
  let hiring: LegisproHiring | null = null;
  if (access === "active") {
    try {
      hiring = await deps.loadHiring(org.id);
    } catch {
      hiring = null;
    }
  }

  const result = await deps.push(deps.config, organizationTenantSlug(org.id), {
    name: org.name,
    modules,
    limits,
    syncedAt: revisionAt.toISOString(),
    commercialMode: mode,
    ...(access ? { access } : {}),
    ...(hiring ? { hiring } : {}),
    trialEndsAt,
    owner: {
      name: owner.user.name,
      email: owner.user.email,
      ...(owner.user.hasPassword === false ? { passwordless: true } : {}),
      // Feature-074.5: só se a data é conhecida, nunca a data. O LegisPro
      // encerra os lembretes de data de nascimento do titular.
      birthDateKnown: Boolean(owner.user.birthDate),
      // Feature-049: o titular que já declarou aqui não declara de novo lá.
      ...(owner.user.adultDeclaredAt
        ? {
            adultDeclaredAt: owner.user.adultDeclaredAt.toISOString(),
            adultDeclarationVersion:
              owner.user.adultDeclarationVersion ?? undefined,
          }
        : {}),
    },
    plan: await deps.welcomePlan(org.id, packageCode),
  });
  if (result.kind !== "ok") {
    await trail(`Ponte Legispro: falha ao sincronizar (${describe(result)}).`);
    await notifyLegisproSync(prisma, {
      organizationId,
      outcome: "failed",
      now: deps.now,
    });
    return { kind: "failed", reason: describe(result) };
  }
  if (result.ownerCreated) {
    await trail(
      result.ownerEmailSent === false
        ? "Ponte Legispro: escritório criado, mas o e-mail de acesso do titular NÃO foi enviado."
        : "Ponte Legispro: escritório criado e acesso enviado ao titular.",
    );
    // Feature-035: só quando o escritório nasce (o resync não repete aviso).
    await notifyLegisproSync(prisma, {
      organizationId,
      outcome:
        result.ownerEmailSent === false ? "email_not_sent" : "provisioned",
      now: deps.now,
    });
  }
  // Feature-074.3b: marco "escritório disponível" (uma vez) e aviso à equipe
  // quando o teste começou mais de 15 min antes. Nunca derruba o sync.
  try {
    const ready = await recordOfficeReady(org.id, deps.now);
    if (ready?.alert && ready.delayMs !== null) {
      await trail(
        `Ponte Legispro: escritório do teste disponível ${Math.round(ready.delayMs / 60_000)} min depois do início do teste (fim do teste não foi alterado).`,
      );
    }
  } catch {
    // o marco é secundário; a próxima sincronização tenta de novo
  }
  await captureUsageSnapshot(org.id, deps);
  return {
    kind: "synced",
    ownerCreated: result.ownerCreated,
    ownerEmailSent: result.ownerEmailSent,
  };
}

export interface SyncAllResult {
  total: number;
  synced: number;
  skipped: number;
  failed: number;
  bridgeOff: boolean;
}

/** Todas as organizações com `erp_juridico`. Inerte sem URL/segredo da ponte. */
export async function syncAllLegisproOrganizations(
  overrides: Partial<SyncDeps> = {},
): Promise<SyncAllResult> {
  const out: SyncAllResult = {
    total: 0,
    synced: 0,
    skipped: 0,
    failed: 0,
    bridgeOff: false,
  };
  const deps = { ...defaultDeps(overrides.now), ...overrides };
  if (!deps.config) return { ...out, bridgeOff: true };

  let cursor: string | undefined;
  for (;;) {
    const orgs = await prisma.saasOrganization.findMany({
      where: { products: { some: { product: { key: "erp_juridico" } } } },
      orderBy: { id: "asc" },
      take: 50,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      select: { id: true },
    });
    if (orgs.length === 0) break;
    for (const { id } of orgs) {
      out.total += 1;
      try {
        const r = await syncOrganizationToLegispro(id, deps);
        if (r.kind === "synced") out.synced += 1;
        else if (r.kind === "skipped") out.skipped += 1;
        else out.failed += 1;
      } catch {
        out.failed += 1;
      }
    }
    cursor = orgs[orgs.length - 1]!.id;
  }
  return out;
}
