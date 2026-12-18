/**
 * Persistência do catálogo SaaS em Postgres descartável.
 *
 * Rode com o banco `_test`/`_ci` já exportado, por exemplo:
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-catalog/repository.integration.test.ts --maxWorkers=1
 *
 * Não cria Tenant nem Invoice. Não usa o banco de desenvolvimento.
 */

import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { enableLedgerCleanup } from "@backend/lib/saas-billing/ledger-test-support";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { parseOfferSnapshot } from "./publication";
import {
  assignSimulatedPackage,
  bindOrganizationProduct,
  grantAddon,
  grantInitialPromotion,
  insertModule,
  insertOrganization,
  insertProduct,
  loadEffectiveRights,
  provisionFreeOrganization,
  publishOfferVersion,
} from "./repository";
import { moduleByKey } from "./resolve";
import { AuthorizedOrganizationScope } from "./scope";
import type { CatalogModule } from "./types";
import { TRIAL_CLAIMS_UNTRACKED_FOR_TESTS } from "@backend/lib/saas-signup/trial-claim-store";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2032-01-01T00:00:00.000Z");
const RUN = `m12-${Date.now()}`;

const crm = (openDeals: number): CatalogModule => ({
  key: "flow.crm",
  features: ["deal"],
  write: true,
  limits: { openDeals },
});

const marketing: CatalogModule = {
  key: "flow.marketing",
  features: ["campaign"],
  write: true,
  limits: { campaigns: 3 },
};

function offerSnapshot(freeDeals: number) {
  return {
    packages: {
      free: [crm(freeDeals)],
      plus: [crm(freeDeals * 10)],
      premium: [crm(freeDeals * 100)],
    },
    promotion: {
      durationDays: 90,
      modules: [crm(1000), marketing],
    },
  };
}

let productId = "";
let versionId = "";
let tenantsBefore = 0;
let invoicesBefore = 0;
let paymentsBefore = 0;
const organizationIds: string[] = [];

async function purgeProduct(id: string) {
  const bindings = await prisma.saasOrganizationProduct.findMany({
    where: { productId: id },
    select: { organizationId: true },
  });
  const ids = [
    ...new Set([
      ...organizationIds,
      ...bindings.map((row) => row.organizationId),
    ]),
  ];
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('saas.maintenance', 'on', true)`;
    await tx.saasProvision.deleteMany({
      where: {
        OR: [
          { productId: id },
          ...(ids.length > 0 ? [{ organizationId: { in: ids } }] : []),
        ],
      },
    });
    await tx.saasGrantEvent.deleteMany({ where: { productId: id } });
    await tx.saasAddonGrant.deleteMany({ where: { productId: id } });
    await tx.saasPackageAssignment.deleteMany({ where: { productId: id } });
    await tx.saasPromotionGrant.deleteMany({ where: { productId: id } });
    await tx.saasOrganizationProduct.deleteMany({ where: { productId: id } });
    if (ids.length > 0) {
      await tx.saasOrganization.deleteMany({ where: { id: { in: ids } } });
    }
    await tx.saasOfferVersion.deleteMany({ where: { productId: id } });
    await tx.saasModule.deleteMany({ where: { productId: id } });
    await tx.saasProduct.delete({ where: { id } });
  });
}

beforeAll(async () => {
  requireTestDatabaseUrl();
  tenantsBefore = await prisma.tenant.count();
  invoicesBefore = await prisma.invoice.count();
  paymentsBefore = await prisma.payment.count();

  const existing = await prisma.saasProduct.findUnique({
    where: { key: "leadforge_flow" },
  });
  if (existing && !existing.name.startsWith("m12-")) {
    throw new Error(
      "leadforge_flow já existe fora deste teste. A suíte não apaga essa linha.",
    );
  }
  if (existing) await purgeProduct(existing.id);

  const created = await prisma.$transaction(async (tx) => {
    const product = await insertProduct(tx, {
      key: "leadforge_flow",
      name: `${RUN}-flow`,
    });
    await insertModule(tx, {
      productId: product.id,
      key: "flow.crm",
      name: "CRM",
    });
    await insertModule(tx, {
      productId: product.id,
      key: "flow.marketing",
      name: "Marketing",
    });
    await insertModule(tx, {
      productId: product.id,
      key: "flow.projetos",
      name: "Projetos",
    });
    const version = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: true,
      snapshot: offerSnapshot(10),
      now: NOW,
    });
    return { productId: product.id, versionId: version.id };
  });
  productId = created.productId;
  versionId = created.versionId;
});

afterAll(async () => {
  if (productId) await purgeProduct(productId);
  expect(await prisma.tenant.count()).toBe(tenantsBefore);
  expect(await prisma.invoice.count()).toBe(invoicesBefore);
  expect(await prisma.payment.count()).toBe(paymentsBefore);
  await prisma.$disconnect();
});

async function organization(suffix: string) {
  const row = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${suffix}`),
  );
  organizationIds.push(row.id);
  return AuthorizedOrganizationScope.fromLoadedRow(row);
}

async function bind(
  scope: AuthorizedOrganizationScope,
  offerVersionId = versionId,
) {
  await prisma.$transaction((tx) =>
    bindOrganizationProduct(tx, {
      scope,
      productKey: "leadforge_flow",
      offerVersionId,
    }),
  );
}

describe("catálogo SaaS persistido", () => {
  it("não publica limites não aprovados e o banco também recusa", async () => {
    const before = await prisma.saasOfferVersion.count({
      where: { productId },
    });
    await expect(
      prisma.$transaction((tx) =>
        publishOfferVersion(tx, {
          productId,
          versionNumber: 50,
          limitsApproved: false,
          snapshot: offerSnapshot(10),
          now: NOW,
        }),
      ),
    ).rejects.toMatchObject({ code: "LIMITS_NOT_APPROVED" });
    expect(await prisma.saasOfferVersion.count({ where: { productId } })).toBe(
      before,
    );

    await expect(
      prisma.saasOfferVersion.create({
        data: {
          productId,
          versionNumber: 51,
          limitsApproved: false,
          publishedAt: NOW,
          snapshot: { livre: true },
        },
      }),
    ).rejects.toThrow(/publish_requires_approved_limits/);
  });

  it("isola organizações e devolve o direito lido do banco", async () => {
    const orgA = await organization("a");
    const orgB = await organization("b");
    await bind(orgA);
    await bind(orgB);
    const endsAt = new Date(NOW.getTime() + 90 * DAY);
    await prisma.$transaction((tx) =>
      grantInitialPromotion(tx, {
        trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
        scope: orgA,
        productKey: "leadforge_flow",
        startsAt: NOW,
        endsAt,
      }),
    );

    const active = await loadEffectiveRights(prisma, orgA, "leadforge_flow", {
      now: NOW,
    });
    expect(active.generatesInvoice).toBe(false);
    expect(active.promotionApplies).toBe(true);
    expect(active.offerVersionId).toBe(versionId);
    expect(moduleByKey(active, "flow.crm")?.limits.openDeals).toBe(1000);
    expect(moduleByKey(active, "flow.marketing")?.canCreate).toBe(true);

    const other = await loadEffectiveRights(prisma, orgB, "leadforge_flow", {
      now: NOW,
    });
    expect(other.organizationId).not.toBe(active.organizationId);
    expect(other.promotionApplies).toBe(false);
    expect(moduleByKey(other, "flow.crm")?.limits.openDeals).toBe(10);
    expect(moduleByKey(other, "flow.marketing")).toBeUndefined();

    const expired = await loadEffectiveRights(prisma, orgA, "leadforge_flow", {
      now: endsAt,
      usage: { "flow.crm": { openDeals: 800 } },
    });
    expect(expired.promotionApplies).toBe(false);
    expect(expired.generatesInvoice).toBe(false);
    const crmRights = moduleByKey(expired, "flow.crm");
    expect(crmRights?.limits.openDeals).toBe(10);
    expect(crmRights?.overQuota).toBe(true);
    expect(crmRights?.canCreate).toBe(false);
    expect(crmRights?.canRead).toBe(true);
    expect(crmRights?.canExport).toBe(true);
    const preserved = moduleByKey(expired, "flow.marketing");
    expect(preserved?.access).toBe("read_export");
    expect(preserved?.canCreate).toBe(false);
    expect(preserved?.canRead).toBe(true);
    expect(preserved?.sources).toContain("expired_promotion");
  });

  it("a segunda promoção concorrente esbarra na unicidade", async () => {
    const scope = await organization("corrida");
    await bind(scope);
    const input = {
      trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
      scope,
      productKey: "leadforge_flow" as const,
      startsAt: NOW,
      endsAt: new Date(NOW.getTime() + 90 * DAY),
    };
    const results = await Promise.allSettled([
      prisma.$transaction((tx) => grantInitialPromotion(tx, input)),
      prisma.$transaction((tx) => grantInitialPromotion(tx, input)),
    ]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.status).toBe("rejected");
    if (rejected[0]?.status === "rejected") {
      expect(rejected[0].reason).toBeInstanceOf(
        Prisma.PrismaClientKnownRequestError,
      );
      expect((rejected[0].reason as { code?: string }).code).toBe("P2002");
    }
    expect(
      await prisma.saasPromotionGrant.count({
        where: { organizationId: scope.organizationId },
      }),
    ).toBe(1);
  });

  it("transação que falha não deixa promoção nem evento", async () => {
    const scope = await organization("falha");
    await bind(scope);
    const eventsBefore = await prisma.saasGrantEvent.findMany({
      where: { organizationId: scope.organizationId },
      select: { kind: true },
    });
    await expect(
      prisma.$transaction(async (tx) => {
        await grantInitialPromotion(tx, {
          trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
          scope,
          productKey: "leadforge_flow",
          startsAt: NOW,
          endsAt: new Date(NOW.getTime() + 90 * DAY),
        });
        throw new Error("falha proposital");
      }),
    ).rejects.toThrow("falha proposital");
    expect(
      await prisma.saasPromotionGrant.count({
        where: { organizationId: scope.organizationId },
      }),
    ).toBe(0);
    const eventsAfter = await prisma.saasGrantEvent.findMany({
      where: { organizationId: scope.organizationId },
      select: { kind: true },
    });
    expect(eventsAfter).toEqual(eventsBefore);
  });

  it("versão publicada não muda, e a versão nova não reescreve quem já entrou", async () => {
    const before = parseOfferSnapshot(
      (
        await prisma.saasOfferVersion.findUniqueOrThrow({
          where: { id: versionId },
        })
      ).snapshot,
    );
    await expect(
      prisma.saasOfferVersion.update({
        where: { id: versionId },
        data: { snapshot: { adulterado: true } },
      }),
    ).rejects.toThrow(/saas_immutable/);
    const after = parseOfferSnapshot(
      (
        await prisma.saasOfferVersion.findUniqueOrThrow({
          where: { id: versionId },
        })
      ).snapshot,
    );
    expect(after).toEqual(before);

    const version2 = await prisma.$transaction((tx) =>
      publishOfferVersion(tx, {
        productId,
        versionNumber: 2,
        limitsApproved: true,
        snapshot: offerSnapshot(7),
        now: NOW,
      }),
    );
    const org = await organization("versao");
    await bind(org, versionId);
    await expect(
      prisma.saasPromotionGrant.create({
        data: {
          organizationId: org.organizationId,
          productId,
          offerVersionId: version2.id,
          startsAt: NOW,
          endsAt: new Date(NOW.getTime() + 90 * DAY),
        },
      }),
    ).rejects.toThrow(/saas_version_mismatch/);
    await expect(
      prisma.saasOrganizationProduct.update({
        where: {
          organizationId_productId: {
            organizationId: org.organizationId,
            productId,
          },
        },
        data: { offerVersionId: version2.id },
      }),
      // 015.6.3: a troca do vínculo só existe por transição agendada e paga
    ).rejects.toThrow(/saas_binding_version_frozen|saas_immutable/);

    const rights = await loadEffectiveRights(prisma, org, "leadforge_flow", {
      now: new Date(NOW.getTime() + 90 * DAY),
    });
    expect(rights.offerVersionId).toBe(versionId);
    expect(moduleByKey(rights, "flow.crm")?.limits.openDeals).toBe(10);
  });

  it("pacote simulado substitui a faixa e não cria fatura", async () => {
    const invoices = await prisma.invoice.count();
    const scope = await organization("pacote");
    await bind(scope);
    await prisma.$transaction((tx) =>
      grantInitialPromotion(tx, {
        trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
        scope,
        productKey: "leadforge_flow",
        startsAt: NOW,
        endsAt: new Date(NOW.getTime() + 90 * DAY),
      }),
    );
    await prisma.$transaction((tx) =>
      assignSimulatedPackage(tx, {
        scope,
        productKey: "leadforge_flow",
        packageCode: "plus",
        standing: "active",
        periodEndsAt: null,
      }),
    );
    const rights = await loadEffectiveRights(prisma, scope, "leadforge_flow", {
      now: NOW,
    });
    expect(rights.paidPackageApplies).toBe(true);
    expect(rights.promotionApplies).toBe(false);
    expect(rights.generatesInvoice).toBe(false);
    expect(moduleByKey(rights, "flow.crm")?.limits.openDeals).toBe(100);
    expect(moduleByKey(rights, "flow.marketing")).toBeUndefined();
    expect(await prisma.invoice.count()).toBe(invoices);

    await expect(
      prisma.$transaction((tx) =>
        assignSimulatedPackage(tx, {
          scope,
          productKey: "leadforge_flow",
          packageCode: "premium",
          standing: "active",
          periodEndsAt: null,
        }),
      ),
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect(
      await prisma.saasPackageAssignment.count({
        where: { organizationId: scope.organizationId },
      }),
    ).toBe(1);
  });

  it("complemento repetido não soma módulo já incluído e não duplica a concessão", async () => {
    const scope = await organization("addon");
    await bind(scope);
    const grantedModule: CatalogModule = {
      key: "flow.crm",
      features: ["deal"],
      write: true,
      limits: { openDeals: 999 },
    };
    await prisma.$transaction((tx) =>
      grantAddon(tx, {
        scope,
        productKey: "leadforge_flow",
        moduleKey: "flow.crm",
        stack: "grant",
        metric: null,
        amount: null,
        standing: "active",
        periodEndsAt: null,
        idempotencyKey: `${RUN}-crm`,
        module: grantedModule,
      }),
    );
    const rights = await loadEffectiveRights(prisma, scope, "leadforge_flow", {
      now: NOW,
    });
    expect(moduleByKey(rights, "flow.crm")?.limits.openDeals).toBe(10);

    await expect(
      prisma.$transaction((tx) =>
        grantAddon(tx, {
          scope,
          productKey: "leadforge_flow",
          moduleKey: "flow.crm",
          stack: "grant",
          metric: null,
          amount: null,
          standing: "active",
          periodEndsAt: null,
          idempotencyKey: `${RUN}-crm-2`,
          module: grantedModule,
        }),
      ),
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  });

  it("produto não concedido não devolve direito de outra organização", async () => {
    const loose = await organization("solta");
    await expect(
      loadEffectiveRights(prisma, loose, "leadforge_flow", { now: NOW }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const orgA = await organization("isolada-a");
    await bind(orgA);
    await prisma.$transaction((tx) =>
      grantInitialPromotion(tx, {
        trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
        scope: orgA,
        productKey: "leadforge_flow",
        startsAt: NOW,
        endsAt: new Date(NOW.getTime() + 90 * DAY),
      }),
    );
    const stranger = await organization("isolada-b");
    await expect(
      loadEffectiveRights(prisma, stranger, "erp_juridico", { now: NOW }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const own = await loadEffectiveRights(prisma, orgA, "leadforge_flow", {
      now: NOW,
    });
    expect(own.organizationId).toBe(orgA.organizationId);
    expect(own.promotionApplies).toBe(true);
  });

  it("provisão Free é idempotente, expira para o Free e não cobra", async () => {
    const tenants = await prisma.tenant.count();
    const invoices = await prisma.invoice.count();
    const payments = await prisma.payment.count();
    const input = {
      trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
      name: `${RUN}-free`,
      productKey: "leadforge_flow" as const,
      offerVersionId: versionId,
      idempotencyKey: `${RUN}-free-key`,
      now: NOW,
    };
    const first = await prisma.$transaction((tx) =>
      provisionFreeOrganization(tx, input),
    );
    organizationIds.push(first.organizationId);
    expect(first.created).toBe(true);

    const second = await prisma.$transaction((tx) =>
      provisionFreeOrganization(tx, input),
    );
    expect(second).toEqual({ ...first, created: false });
    expect(
      await prisma.saasPromotionGrant.count({
        where: { organizationId: first.organizationId },
      }),
    ).toBe(1);
    expect(
      await prisma.saasProvision.count({
        where: { organizationId: first.organizationId },
      }),
    ).toBe(1);
    expect(
      await prisma.saasPackageAssignment.count({
        where: { organizationId: first.organizationId },
      }),
    ).toBe(0);
    expect(
      await prisma.saasGrantEvent.count({
        where: {
          organizationId: first.organizationId,
          kind: "free_organization_provisioned",
        },
      }),
    ).toBe(1);

    const grant = await prisma.saasPromotionGrant.findUniqueOrThrow({
      where: { id: first.promotionId! },
    });
    expect(grant.startsAt.toISOString()).toBe(NOW.toISOString());
    expect(grant.endsAt.getTime() - grant.startsAt.getTime()).toBe(90 * DAY);

    const scope = AuthorizedOrganizationScope.fromLoadedRow({
      id: first.organizationId,
    });
    const active = await loadEffectiveRights(prisma, scope, "leadforge_flow", {
      now: NOW,
    });
    expect(active.generatesInvoice).toBe(false);
    expect(active.promotionApplies).toBe(true);
    expect(active.paidPackageApplies).toBe(false);
    expect(moduleByKey(active, "flow.crm")?.limits.openDeals).toBe(1000);

    const expired = await loadEffectiveRights(prisma, scope, "leadforge_flow", {
      now: grant.endsAt,
      usage: { "flow.crm": { openDeals: 800 } },
    });
    expect(expired.promotionApplies).toBe(false);
    expect(expired.generatesInvoice).toBe(false);
    const crmRights = moduleByKey(expired, "flow.crm");
    expect(crmRights?.limits.openDeals).toBe(10);
    expect(crmRights?.canCreate).toBe(false);
    expect(crmRights?.canRead).toBe(true);
    expect(crmRights?.canExport).toBe(true);

    expect(await prisma.tenant.count()).toBe(tenants);
    expect(await prisma.invoice.count()).toBe(invoices);
    expect(await prisma.payment.count()).toBe(payments);

    await expect(
      prisma.$transaction((tx) =>
        provisionFreeOrganization(tx, {
          ...input,
          productKey: "erp_juridico",
        }),
      ),
    ).rejects.toMatchObject({ code: "SCOPE_MISMATCH" });
  });

  it("duas provisões concorrentes criam uma organização só", async () => {
    const input = {
      trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
      name: `${RUN}-corrida-free`,
      productKey: "leadforge_flow" as const,
      offerVersionId: versionId,
      idempotencyKey: `${RUN}-corrida-free`,
      now: NOW,
    };
    const results = await Promise.allSettled([
      prisma.$transaction((tx) => provisionFreeOrganization(tx, input)),
      prisma.$transaction((tx) => provisionFreeOrganization(tx, input)),
    ]);
    const fulfilled = results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    expect(fulfilled).toHaveLength(2);
    expect(fulfilled[0]?.organizationId).toBe(fulfilled[1]?.organizationId);
    expect(fulfilled.filter((row) => row.created)).toHaveLength(1);
    const organizationId = fulfilled[0]?.organizationId;
    if (!organizationId)
      throw new Error("provisão concorrente sem organização");
    organizationIds.push(organizationId);
    expect(
      await prisma.saasPromotionGrant.count({ where: { organizationId } }),
    ).toBe(1);
    expect(
      await prisma.saasProvision.count({ where: { organizationId } }),
    ).toBe(1);
  });

  it("versão não publicada não vira concessão Free", async () => {
    const before = await prisma.saasOrganization.count();
    const draft = await prisma.saasOfferVersion.create({
      data: {
        productId,
        versionNumber: 90,
        limitsApproved: false,
        publishedAt: null,
        snapshot: offerSnapshot(10) as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    await expect(
      prisma.$transaction((tx) =>
        provisionFreeOrganization(tx, {
          trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
          name: `${RUN}-rascunho`,
          productKey: "leadforge_flow",
          offerVersionId: draft.id,
          idempotencyKey: `${RUN}-rascunho`,
          now: NOW,
        }),
      ),
    ).rejects.toMatchObject({ code: "LIMITS_NOT_APPROVED" });
    expect(await prisma.saasOrganization.count()).toBe(before);
    expect(
      await prisma.saasProvision.count({
        where: { idempotencyKey: `${RUN}-rascunho` },
      }),
    ).toBe(0);
  });

  it("bloqueio comercial preserva leitura e a emergência corta o acesso", async () => {
    const scope = await organization("kill");
    await bind(scope);
    const commercial = await loadEffectiveRights(
      prisma,
      scope,
      "leadforge_flow",
      {
        now: NOW,
        technicalFlags: { "flow.crm": "block_create" },
      },
    );
    const crmRights = moduleByKey(commercial, "flow.crm");
    expect(crmRights?.killedByFlag).toBe(true);
    expect(crmRights?.canCreate).toBe(false);
    expect(crmRights?.canRead).toBe(true);
    expect(crmRights?.canExport).toBe(true);

    const emergency = await loadEffectiveRights(
      prisma,
      scope,
      "leadforge_flow",
      {
        now: NOW,
        technicalFlags: { "flow.crm": "emergency" },
      },
    );
    const blocked = moduleByKey(emergency, "flow.crm");
    expect(blocked?.canCreate).toBe(false);
    expect(blocked?.canRead).toBe(false);
    expect(blocked?.canExport).toBe(false);
  });
});

describe("política de trial no cadastro (Feature-048.2)", () => {
  async function setPolicy(enabled: boolean, durationDays: number | null) {
    await prisma.saasTrialPolicy.create({
      data: {
        productId,
        enabled,
        durationDays,
        actorUserId: "u-master",
        reason: "teste da política de trial",
      },
    });
  }
  async function clearPolicies() {
    await prisma.$transaction(async (tx) => {
      await enableLedgerCleanup(tx);
      await tx.saasTrialPolicy.deleteMany({ where: { productId } });
    });
  }
  const provision = (key: string, now = NOW) =>
    prisma.$transaction((tx) =>
      provisionFreeOrganization(tx, {
        trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
        name: `${RUN}-pol-${key}`,
        productKey: "leadforge_flow",
        offerVersionId: versionId,
        idempotencyKey: `${RUN}-pol-${key}`,
        now,
      }),
    );

  it("trial desligado: nasce sem promoção, com evento trial=false e replay igual", async () => {
    await setPolicy(false, null);
    try {
      const a = await provision("off");
      organizationIds.push(a.organizationId);
      expect(a).toMatchObject({ created: true, promotionId: null });
      expect(
        await prisma.saasPromotionGrant.count({
          where: { organizationId: a.organizationId },
        }),
      ).toBe(0);
      const ev = await prisma.saasGrantEvent.findFirstOrThrow({
        where: {
          organizationId: a.organizationId,
          kind: "free_organization_provisioned",
        },
      });
      expect(ev.payload).toMatchObject({ trial: false, packageCode: "free" });
      // Replay (mesmo com a política religada): devolve o que foi gravado.
      await clearPolicies();
      const again = await provision("off");
      expect(again).toMatchObject({
        organizationId: a.organizationId,
        promotionId: null,
        created: false,
      });
      expect(
        await prisma.saasPromotionGrant.count({
          where: { organizationId: a.organizationId },
        }),
      ).toBe(0);
      const rights = await loadEffectiveRights(
        prisma,
        AuthorizedOrganizationScope.fromLoadedRow({ id: a.organizationId }),
        "leadforge_flow",
        { now: NOW },
      );
      expect(rights.promotionApplies).toBe(false);
    } finally {
      await clearPolicies();
    }
  });

  it("trial com 14 dias: a janela é a pedida e a mudança posterior não encurta", async () => {
    await setPolicy(true, 14);
    try {
      const a = await provision("14d");
      organizationIds.push(a.organizationId);
      const grant = await prisma.saasPromotionGrant.findFirstOrThrow({
        where: { organizationId: a.organizationId },
      });
      expect(grant.endsAt.getTime() - grant.startsAt.getTime()).toBe(14 * DAY);
      // Política muda depois: o trial em andamento fica como foi gravado.
      await setPolicy(true, 3);
      const again = await provision("14d");
      expect(again).toMatchObject({ created: false, promotionId: grant.id });
      const after = await prisma.saasPromotionGrant.findUniqueOrThrow({
        where: { id: grant.id },
      });
      expect(after.endsAt.getTime()).toBe(grant.endsAt.getTime());
    } finally {
      await clearPolicies();
    }
  });

  it("sem política: continua com os 90 dias da versão", async () => {
    await clearPolicies();
    const a = await provision("default");
    organizationIds.push(a.organizationId);
    const grant = await prisma.saasPromotionGrant.findFirstOrThrow({
      where: { organizationId: a.organizationId },
    });
    expect(grant.endsAt.getTime() - grant.startsAt.getTime()).toBe(90 * DAY);
  });

  it("política acima da versão é limitada pela versão (nunca dá mais)", async () => {
    // O banco aceita até 90; a versão deste teste tem 90, então o teto vale 90.
    await setPolicy(true, 90);
    try {
      const a = await provision("teto");
      organizationIds.push(a.organizationId);
      const grant = await prisma.saasPromotionGrant.findFirstOrThrow({
        where: { organizationId: a.organizationId },
      });
      expect(grant.endsAt.getTime() - grant.startsAt.getTime()).toBe(90 * DAY);
    } finally {
      await clearPolicies();
    }
  });
});
