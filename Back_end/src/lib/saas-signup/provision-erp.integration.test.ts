/**
 * Cadastro do Legispro e "Adicionar Legispro" (Feature-032.3): a organização
 * nasce (ou ganha o produto) vinculada à versão liberada do `erp_juridico`
 * com o trial da própria versão, tenant `org-{id}`, dono único e sem elevar
 * papel (Bug-021). Versão publicada só dentro deste teste.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-signup/provision-erp.integration.test.ts --maxWorkers=1
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const bridge = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock("@backend/lib/saas-legispro-bridge/after-provision", () => ({
  notifyLegisproAfterProvision: bridge.notify,
  syncLegisproForOrganization: vi.fn(),
}));
vi.mock("@backend/lib/automacoes/repository", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/automacoes/repository")
  >()),
  triggerAutomationsByType: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@backend/lib/tracking/crmPurchase", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/tracking/crmPurchase")
  >()),
  sendMetaPurchaseForWonDeal: vi.fn().mockResolvedValue(undefined),
}));

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  insertModule,
  insertProduct,
  publishOfferVersion,
} from "@backend/lib/saas-catalog/repository";
import {
  releaseSignupVersion,
  withdrawSignupRelease,
} from "@backend/lib/saas-catalog/release";
import { ERP_OFFER_DRAFT_V1 } from "@backend/lib/saas-catalog/draft-catalog";
import {
  createTestMasterAdmin,
  enableLedgerCleanup,
} from "@backend/lib/saas-billing/ledger-test-support";
import { organizationIdForUser } from "@backend/lib/client-hub/access";
import { resolveActorTenancy } from "@backend/lib/tenant/actor-tenancy";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { enableTrialClaimsForTests } from "./trial-claim-test-support";
import { addLegisproToOrganization } from "./add-product";
import { loadProductAccess } from "../saas-billing/access";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { AuthorizedOrganizationScope } from "@backend/lib/saas-catalog/scope";
import { syncOrganizationToLegispro } from "@backend/lib/saas-legispro-bridge/sync";
import { provisionIdempotencyKey, SIGNUP_PRODUCT_KEY } from "./key";
import { ensureOrganizationTenant } from "./organization-tenant";
import { completeFreeSignup } from "./provision";
import { loadTrialFunnel, loadTrialFunnelByOrigin } from "./trial-funnel";
import { registerPublicSignup } from "./repository";
import {
  loadTrialOffice,
  recordOfficeReady,
  retryTrialOffice,
} from "./trial-office";

requireTestDatabaseUrl();

let disableTrialClaims: (() => Promise<void>) | undefined;

const RUN = `m32${Date.now()}`;
let productId = "";
let versionId = "";
let adminId = "";
const userIds: string[] = [];
const extraOrgIds: string[] = [];

/** Snapshot do Legispro com promoção de 90 dias e Basic pago (028.2). */
function erpSnapshot(): Prisma.InputJsonValue {
  const { packages, promotion } = ERP_OFFER_DRAFT_V1;
  return JSON.parse(
    JSON.stringify({
      packages: {
        free: packages.free,
        plus: packages.plus,
        premium: packages.premium,
      },
      promotion: promotion
        ? { durationDays: promotion.durationDays, modules: promotion.modules }
        : null,
      pricing: {
        stage: "approved",
        currency: "BRL",
        packages: {
          free: { monthlyCents: 5990, yearlyCents: 65900 },
          plus: { monthlyCents: 18900, yearlyCents: 210000 },
          premium: { monthlyCents: 38900, yearlyCents: 445900 },
        },
      },
    }),
  );
}

async function purge() {
  if (!productId) return;
  const bindings = await prisma.saasOrganizationProduct.findMany({
    where: { productId },
    select: { organizationId: true },
  });
  const organizationIds = [
    ...new Set([...bindings.map((b) => b.organizationId), ...extraOrgIds]),
  ];
  const tenants = await prisma.saasOrganization.findMany({
    where: { id: { in: organizationIds }, tenantId: { not: null } },
    select: { tenantId: true },
  });
  const tenantIds = tenants.flatMap((t) => (t.tenantId ? [t.tenantId] : []));
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    await tx.deal.deleteMany({
      where: { saasOrganizationId: { in: organizationIds } },
    });
    await tx.saasTrialPolicy.deleteMany({ where: { productId } });
    await tx.saasOfferRelease.deleteMany({ where: { productId } });
    await tx.saasProvision.deleteMany({ where: { productId } });
    await tx.saasGrantEvent.deleteMany({ where: { productId } });
    await tx.saasPackageAssignment.deleteMany({ where: { productId } });
    // 076.3: registros do teste antes do produto (FK Restrict).
    await tx.saasTrialClaim.deleteMany({ where: { productId } });
    await tx.saasPromotionGrant.deleteMany({ where: { productId } });
    await tx.saasOrganizationProduct.deleteMany({ where: { productId } });
    if (organizationIds.length > 0) {
      await tx.saasOrganization.deleteMany({
        where: { id: { in: organizationIds } },
      });
    }
    if (tenantIds.length > 0) {
      await tx.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    }
    await tx.saasOfferVersion.deleteMany({ where: { productId } });
    await tx.saasModule.deleteMany({ where: { productId } });
    await tx.saasProduct.delete({ where: { id: productId } });
  });
}

/** Feature-074.3: conta confirmada com rascunho de teste, sem contato e sem 2FA. */
async function pessoaTeste() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@signup-erp.test`,
      password: "x",
      name: "pessoa",
      role: "colaborador",
      kind: "HUMAN",
      spaces: [],
      isMasterAdmin: false,
      emailVerifiedAt: new Date(),
      twoFactorEnabled: false,
      adultDeclaredAt: new Date(),
    },
  });
  userIds.push(user.id);
  await prisma.saasSignupDraft.create({
    data: {
      userId: user.id,
      organizationName: "Meu escritório",
      productKey: "erp_juridico",
      intent: "trial",
    },
  });
  return user;
}

async function pessoa(productKey: string) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@signup-erp.test`,
      password: "x",
      name: "Pessoa Legispro",
      role: "colaborador",
      kind: "HUMAN",
      spaces: [],
      isMasterAdmin: false,
      emailVerifiedAt: new Date(),
      twoFactorEnabled: false,
    },
  });
  userIds.push(user.id);
  await prisma.saasSignupDraft.create({
    data: {
      userId: user.id,
      organizationName: `${RUN} escritorio`,
      productKey,
      twoFactorDeferredAt: new Date(),
    },
  });
  return user;
}

function release() {
  return prisma.$transaction((tx) =>
    releaseSignupVersion(tx, {
      productKey: "erp_juridico",
      offerVersionId: versionId,
      actorUserId: adminId,
      reason: "Liberação de teste da 032.3",
      confirmCommercial: true,
    }),
  );
}

function withdraw() {
  return prisma.$transaction((tx) =>
    withdrawSignupRelease(tx, {
      productKey: "erp_juridico",
      actorUserId: adminId,
      reason: "Retirada de teste da 032.3",
    }),
  );
}

/** Organização que já existe (ex.: do Flow), com dono e SEM o Legispro. */
async function organizacaoExistente() {
  const user = await pessoa("leadforge_flow");
  const org = await prisma.saasOrganization.create({
    data: { name: `${RUN} existente` },
  });
  extraOrgIds.push(org.id);
  // Fixture: a chave de provisão do Flow aponta para o catálogo do teste.
  await prisma.saasProvision.create({
    data: {
      idempotencyKey: provisionIdempotencyKey(user.id, SIGNUP_PRODUCT_KEY),
      organizationId: org.id,
      productId,
      offerVersionId: versionId,
    },
  });
  const { tenantId } = await prisma.$transaction((tx) =>
    ensureOrganizationTenant(tx, {
      organizationId: org.id,
      userId: user.id,
    }),
  );
  return { user, organizationId: org.id, tenantId };
}

beforeAll(async () => {
  // 076.3: sem segredo e sem a marca do backfill o teste fica indisponível.
  disableTrialClaims = await enableTrialClaimsForTests(prisma);
  const existing = await prisma.saasProduct.findUnique({
    where: { key: "erp_juridico" },
  });
  if (existing && !existing.name.startsWith("m32")) {
    throw new Error(
      "erp_juridico já existe fora deste teste. A suíte não publica essa linha.",
    );
  }
  if (existing) {
    productId = existing.id;
    await purge();
  }
  productId = await prisma.$transaction(async (tx) => {
    const product = await insertProduct(tx, {
      key: "erp_juridico",
      name: `${RUN} Legispro`,
    });
    for (const [key, name] of [
      ["jur.essencial", "Essencial"],
      ["jur.processos", "Processos"],
      ["jur.documentos", "Documentos"],
      ["jur.financeiro", "Financeiro"],
      // Feature-043: o rascunho do Legispro traz o SIJ no Plus/Premium.
      ["jur.sij", "Publicações SIJ"],
    ] as const) {
      await insertModule(tx, { productId: product.id, key, name });
    }
    await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: true,
      snapshot: erpSnapshot(),
      now: new Date(),
    });
    return product.id;
  });
  const version = await prisma.saasOfferVersion.findFirstOrThrow({
    where: { productId, versionNumber: 1 },
  });
  versionId = version.id;
  adminId = await createTestMasterAdmin(prisma, `${RUN}-admin`);
  userIds.push(adminId);
  await release();
});

afterAll(async () => {
  await disableTrialClaims?.();
});

afterAll(async () => {
  await purge();
  if (userIds.length > 0) {
    await prisma.saasSignupDraft.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});

describe("cadastro do Legispro (032.3)", () => {
  it("o rascunho grava o produto escolhido", async () => {
    const email = `${randomUUID()}@signup-erp.test`;
    const created = await registerPublicSignup({
      organizationName: `${RUN} rascunho`,
      email,
      password: "senha-forte-123456",
      productKey: "erp_juridico",
    });
    expect(created.outcome).toBe("created");
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    userIds.push(user.id);
    const draft = await prisma.saasSignupDraft.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(draft.productKey).toBe("erp_juridico");
  });

  it("074.3 rascunho de teste: sem contato, sem data de nascimento, nome da pessoa a partir do e-mail e intenção retomável", async () => {
    const email = `${randomUUID()}@signup-erp.test`;
    const created = await registerPublicSignup({
      organizationName: "Meu escritório",
      email,
      password: "teste".padEnd(14, "1"),
      productKey: "erp_juridico",
      intent: "trial",
      adult: { birthDate: null, declaredAt: new Date() },
    });
    expect(created.outcome).toBe("created");
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    userIds.push(user.id);
    expect(user.name).toBe(email.split("@")[0]);
    expect(user.birthDate).toBeNull();
    expect(user.adultDeclaredAt).not.toBeNull();
    const draft = await prisma.saasSignupDraft.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(draft).toMatchObject({
      intent: "trial",
      organizationName: "Meu escritório",
      contactName: null,
      cpfCnpj: null,
      packageCode: null,
    });
    // Cadastro retomado (ainda sem confirmar) com outra intenção: vale a última.
    const again = await registerPublicSignup({
      organizationName: "Escritório",
      email,
      password: "outra".padEnd(14, "2"),
      productKey: "erp_juridico",
      intent: "purchase",
    });
    expect(again).toEqual({ outcome: "existing", resendUserId: user.id });
    expect(
      (
        await prisma.saasSignupDraft.findUniqueOrThrow({
          where: { userId: user.id },
        })
      ).intent,
    ).toBe("purchase");
  });

  it("provisiona no produto escolhido com trial, tenant org-{id} e dono único, sem elevar papel", async () => {
    bridge.notify.mockClear();
    const user = await pessoa("erp_juridico");
    const result = await completeFreeSignup({
      userId: user.id,
      action: "provision",
      now: new Date("2033-03-01T12:00:00.000Z"),
    });
    expect(result.kind).toBe("provisioned");
    if (result.kind !== "provisioned") return;
    expect(result.productKey).toBe("erp_juridico");
    expect(result.created).toBe(true);
    expect(result.endsAt).toBe("2033-05-30T12:00:00.000Z"); // 90 dias

    const provision = await prisma.saasProvision.findUniqueOrThrow({
      where: {
        idempotencyKey: provisionIdempotencyKey(user.id, "erp_juridico"),
      },
    });
    expect(provision.productId).toBe(productId);
    expect(
      await prisma.saasProvision.count({
        where: {
          idempotencyKey: provisionIdempotencyKey(user.id, SIGNUP_PRODUCT_KEY),
        },
      }),
    ).toBe(0);

    const orgId = provision.organizationId;
    expect(
      await prisma.saasOrganizationProduct.count({
        where: { organizationId: orgId, productId },
      }),
    ).toBe(1);
    expect(
      await prisma.saasPromotionGrant.count({
        where: { organizationId: orgId, productId },
      }),
    ).toBe(1);
    // o cadastro gratuito nunca cria SaasSubscription
    expect(
      await prisma.saasSubscription.count({ where: { organizationId: orgId } }),
    ).toBe(0);

    // tenant org-{id} e um único vínculo, o do titular
    const org = await prisma.saasOrganization.findUniqueOrThrow({
      where: { id: orgId },
      include: { tenant: true },
    });
    expect(org.tenant?.slug).toBe(`org-${orgId}`);
    const memberships = await prisma.tenantMembership.findMany({
      where: { tenantId: org.tenantId! },
    });
    expect(memberships).toHaveLength(1);
    expect(memberships[0].userId).toBe(user.id);

    // sem elevação de papel
    const stored = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { role: true, isMasterAdmin: true, spaces: true },
    });
    expect(stored).toEqual({
      role: "colaborador",
      isMasterAdmin: false,
      spaces: [],
    });

    // Bug-021: o classificador devolve tenant (é o que faz o requireAuth recusar)
    expect(
      await resolveActorTenancy({ id: user.id, via: "session" }),
    ).toMatchObject({ kind: "tenant", tenantId: org.tenantId });

    // o titular do Legispro é achado como holder
    expect(await organizationIdForUser(user.id)).toMatchObject({ id: orgId });
    // a ponte é chamada depois do commit, só para o Legispro
    expect(bridge.notify).toHaveBeenCalledWith(orgId);
  });

  it("repetir o concluir não cria outra organização nem outro trial", async () => {
    const user = await pessoa("erp_juridico");
    const first = await completeFreeSignup({
      userId: user.id,
      action: "provision",
      now: new Date(),
    });
    const second = await completeFreeSignup({
      userId: user.id,
      action: "provision",
      now: new Date(),
    });
    expect(first.kind === "provisioned" && first.created).toBe(true);
    expect(second.kind === "provisioned" && second.created).toBe(false);
    const provision = await prisma.saasProvision.findUniqueOrThrow({
      where: {
        idempotencyKey: provisionIdempotencyKey(user.id, "erp_juridico"),
      },
    });
    expect(
      await prisma.saasPromotionGrant.count({
        where: { organizationId: provision.organizationId },
      }),
    ).toBe(1);
  });

  it("produto fora da lista no rascunho é recusado e não provisiona nada", async () => {
    const user = await pessoa("produto_inexistente");
    const before = await prisma.saasProvision.count({ where: { productId } });
    await expect(
      completeFreeSignup({
        userId: user.id,
        action: "provision",
        now: new Date(),
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(await prisma.saasProvision.count({ where: { productId } })).toBe(
      before,
    );
  });

  it("sem versão liberada o concluir recusa e nada é criado", async () => {
    await withdraw();
    try {
      const user = await pessoa("erp_juridico");
      const before = await prisma.saasProvision.count({ where: { productId } });
      await expect(
        completeFreeSignup({
          userId: user.id,
          action: "provision",
          now: new Date(),
        }),
      ).rejects.toMatchObject({ code: "LIMITS_NOT_APPROVED" });
      expect(await prisma.saasProvision.count({ where: { productId } })).toBe(
        before,
      );
      const stored = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { role: true },
      });
      expect(stored.role).toBe("colaborador");
    } finally {
      await release();
    }
  });
});

describe("checkout do LegisPro (Feature-036)", () => {
  it("o rascunho guarda plano e ciclo da landing (sobrevive sem o cookie)", async () => {
    const email = `${randomUUID()}@signup-erp.test`;
    await registerPublicSignup({
      organizationName: `${RUN} plano`,
      email,
      password: "senha-forte-123456",
      productKey: "erp_juridico",
      planChoice: { plano: "free", ciclo: "monthly" },
    });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    userIds.push(user.id);
    const draft = await prisma.saasSignupDraft.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(draft).toMatchObject({
      packageCode: "free",
      billingCycle: "monthly",
    });
  });

  it("provision_checkout cria a organização sem 2FA e registra o adiamento", async () => {
    const user = await pessoa("erp_juridico");
    await prisma.saasSignupDraft.update({
      where: { userId: user.id },
      data: { twoFactorDeferredAt: null },
    });
    // o caminho comum continua parando no 2FA
    await expect(
      completeFreeSignup({
        userId: user.id,
        action: "provision",
        now: new Date("2033-03-01T12:00:00.000Z"),
      }),
    ).rejects.toMatchObject({ status: 403 });
    const result = await completeFreeSignup({
      userId: user.id,
      action: "provision_checkout",
      now: new Date("2033-03-01T12:00:00.000Z"),
    });
    expect(result).toMatchObject({ kind: "provisioned", created: true });
    const draft = await prisma.saasSignupDraft.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(draft.twoFactorDeferredAt).not.toBeNull();
  });

  it("o Flow não usa o caminho do checkout", async () => {
    const user = await pessoa(SIGNUP_PRODUCT_KEY);
    await prisma.saasSignupDraft.update({
      where: { userId: user.id },
      data: { twoFactorDeferredAt: null },
    });
    await expect(
      completeFreeSignup({
        userId: user.id,
        action: "provision_checkout",
        now: new Date("2033-03-01T12:00:00.000Z"),
      }),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe("Adicionar Legispro a organização existente (032.3)", () => {
  it("vincula o produto à MESMA organização, com trial, sem novo tenant nem vínculo", async () => {
    bridge.notify.mockClear();
    const { user, organizationId, tenantId } = await organizacaoExistente();
    const membershipsBefore = await prisma.tenantMembership.count({
      where: { tenantId },
    });
    const orgsBefore = await prisma.saasOrganization.count();
    const tenantsBefore = await prisma.tenant.count();

    const result = await addLegisproToOrganization(user.id);
    expect(result).toEqual({
      created: true,
      organizationId,
      trialAlreadyUsed: false,
    });

    expect(
      await prisma.saasOrganizationProduct.count({
        where: { organizationId, productId },
      }),
    ).toBe(1);
    expect(
      await prisma.saasPromotionGrant.count({
        where: { organizationId, productId },
      }),
    ).toBe(1);
    expect(
      await prisma.saasSubscription.count({ where: { organizationId } }),
    ).toBe(0);
    const org = await prisma.saasOrganization.findUniqueOrThrow({
      where: { id: organizationId },
    });
    expect(org.tenantId).toBe(tenantId);
    expect(await prisma.tenantMembership.count({ where: { tenantId } })).toBe(
      membershipsBefore,
    );
    expect(await prisma.saasOrganization.count()).toBe(orgsBefore);
    expect(await prisma.tenant.count()).toBe(tenantsBefore);
    const stored = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { role: true, isMasterAdmin: true, spaces: true },
    });
    expect(stored).toEqual({
      role: "colaborador",
      isMasterAdmin: false,
      spaces: [],
    });
    expect(bridge.notify).toHaveBeenCalledTimes(1);
    expect(bridge.notify).toHaveBeenCalledWith(organizationId);
  });

  it("repetir é idempotente: sem segundo trial e sem nova chamada da ponte", async () => {
    const { user, organizationId } = await organizacaoExistente();
    await addLegisproToOrganization(user.id);
    bridge.notify.mockClear();
    const again = await addLegisproToOrganization(user.id);
    expect(again.created).toBe(false);
    expect(
      await prisma.saasPromotionGrant.count({
        where: { organizationId, productId },
      }),
    ).toBe(1);
    expect(bridge.notify).not.toHaveBeenCalled();
  });

  it("duas chamadas simultâneas geram um único vínculo e um único trial", async () => {
    const { user, organizationId } = await organizacaoExistente();
    const results = await Promise.allSettled([
      addLegisproToOrganization(user.id),
      addLegisproToOrganization(user.id),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(
      await prisma.saasOrganizationProduct.count({
        where: { organizationId, productId },
      }),
    ).toBe(1);
    expect(
      await prisma.saasPromotionGrant.count({
        where: { organizationId, productId },
      }),
    ).toBe(1);
  });

  it("sem versão liberada recusa com mensagem clara e não grava nada", async () => {
    const { user, organizationId } = await organizacaoExistente();
    await withdraw();
    bridge.notify.mockClear();
    try {
      await expect(addLegisproToOrganization(user.id)).rejects.toMatchObject({
        status: 409,
        message:
          "Ainda não há uma versão publicada para criar a organização. Nada foi concedido.",
      });
      expect(
        await prisma.saasOrganizationProduct.count({
          where: { organizationId, productId },
        }),
      ).toBe(0);
      expect(
        await prisma.saasPromotionGrant.count({ where: { organizationId } }),
      ).toBe(0);
      expect(bridge.notify).not.toHaveBeenCalled();
    } finally {
      await release();
    }
  });

  it("quem não é titular não adiciona o produto", async () => {
    const stranger = await pessoa("leadforge_flow");
    await expect(addLegisproToOrganization(stranger.id)).rejects.toMatchObject({
      status: 403,
    });
  });
});

describe("política de trial no cadastro e em Adicionar produto (048.2)", () => {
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

  it("cadastro com trial desligado: organização nasce sem promoção e o resultado diz isso", async () => {
    await setPolicy(false, null);
    try {
      const user = await pessoa("erp_juridico");
      const result = await completeFreeSignup({
        userId: user.id,
        action: "provision",
        now: new Date("2033-03-01T12:00:00.000Z"),
      });
      expect(result.kind).toBe("provisioned");
      if (result.kind !== "provisioned") return;
      expect(result.created).toBe(true);
      expect(result.endsAt).toBeNull();
      const provision = await prisma.saasProvision.findUniqueOrThrow({
        where: {
          idempotencyKey: provisionIdempotencyKey(user.id, "erp_juridico"),
        },
      });
      expect(
        await prisma.saasPromotionGrant.count({
          where: { organizationId: provision.organizationId },
        }),
      ).toBe(0);
      // Repetir devolve o mesmo, sem trial novo mesmo com a política religada.
      await clearPolicies();
      const again = await completeFreeSignup({
        userId: user.id,
        action: "provision",
        now: new Date("2033-03-02T12:00:00.000Z"),
      });
      expect(again).toMatchObject({
        kind: "provisioned",
        created: false,
        endsAt: null,
      });
      expect(
        await prisma.saasPromotionGrant.count({
          where: { organizationId: provision.organizationId },
        }),
      ).toBe(0);
    } finally {
      await clearPolicies();
    }
  });

  it("cadastro com 7 dias: o trial dura 7 dias", async () => {
    await setPolicy(true, 7);
    try {
      const user = await pessoa("erp_juridico");
      const result = await completeFreeSignup({
        userId: user.id,
        action: "provision",
        now: new Date("2033-03-01T12:00:00.000Z"),
      });
      expect(result).toMatchObject({
        kind: "provisioned",
        endsAt: "2033-03-08T12:00:00.000Z",
      });
    } finally {
      await clearPolicies();
    }
  });

  it("074.1 caso de referência: liberado às 10h de 16/12/2026 (São Paulo), vence às 10h de 23/12/2026 e mudança posterior da política não encurta", async () => {
    await setPolicy(true, 7);
    try {
      const user = await pessoa("erp_juridico");
      // 10:00 em São Paulo (UTC-3, sem horário de verão) = 13:00 UTC.
      const result = await completeFreeSignup({
        userId: user.id,
        action: "provision",
        now: new Date("2026-12-16T13:00:00.000Z"),
      });
      expect(result).toMatchObject({
        kind: "provisioned",
        endsAt: "2026-12-23T13:00:00.000Z", // 168 h corridas
      });
      const provision = await prisma.saasProvision.findUniqueOrThrow({
        where: {
          idempotencyKey: provisionIdempotencyKey(user.id, "erp_juridico"),
        },
      });
      // O gestor desliga e depois encurta: a concessão gravada não muda.
      await setPolicy(false, null);
      await setPolicy(true, 3);
      const grant = await prisma.saasPromotionGrant.findFirstOrThrow({
        where: { organizationId: provision.organizationId },
      });
      expect(grant.endsAt.toISOString()).toBe("2026-12-23T13:00:00.000Z");
      expect(grant.endsAt.getTime() - grant.startsAt.getTime()).toBe(
        168 * 60 * 60 * 1000,
      );
      const scope = AuthorizedOrganizationScope.fromLoadedRow({
        id: provision.organizationId,
      });
      const before = await loadEffectiveRights(prisma, scope, "erp_juridico", {
        now: new Date("2026-12-23T12:59:59.999Z"),
      });
      const after = await loadEffectiveRights(prisma, scope, "erp_juridico", {
        now: new Date("2026-12-23T13:00:00.000Z"),
      });
      expect(before.promotionApplies).toBe(true);
      expect(before.modules.some((m) => m.canCreate)).toBe(true);
      // Vencido: Basic é pago nesta versão, não há piso gratuito; os dados
      // ficam em leitura/exportação (nada apagado, nada cobrado).
      expect(after.promotionApplies).toBe(false);
      expect(after.modules.some((m) => m.canCreate)).toBe(false);
      expect(after.modules.every((m) => m.canRead)).toBe(true);
      expect(
        await loadProductAccess(
          prisma,
          provision.organizationId,
          "erp_juridico",
          new Date("2026-12-23T13:00:00.000Z"),
        ),
      ).toBe("active");
      expect(
        await prisma.saasCharge.count({
          where: { organizationId: provision.organizationId },
        }),
      ).toBe(0);
    } finally {
      await clearPolicies();
    }
  });

  it("074.2 teste novo não leva o SIJ ao LegisPro; concessão antiga (sem a marca) mantém", async () => {
    await setPolicy(true, 7);
    try {
      const user = await pessoa("erp_juridico");
      const now = new Date();
      await completeFreeSignup({ userId: user.id, action: "provision", now });
      const provision = await prisma.saasProvision.findUniqueOrThrow({
        where: {
          idempotencyKey: provisionIdempotencyKey(user.id, "erp_juridico"),
        },
      });
      const event = await prisma.saasGrantEvent.findFirstOrThrow({
        where: {
          organizationId: provision.organizationId,
          kind: "promotion_granted",
        },
      });
      expect(event.payload).toMatchObject({ paidProvidersBlocked: true });

      const sent: { modules: string[]; limits: Record<string, unknown> }[] = [];
      const push = vi.fn(async (_c: unknown, _slug: string, body: never) => {
        sent.push(body);
        return { kind: "ok", ownerCreated: false, ownerEmailSent: true };
      });
      const deps = {
        config: { url: "https://legispro.invalid", secret: "s".repeat(40) },
        push,
        pullFacts: vi.fn(async () => ({ kind: "unreachable" })),
        loadHiring: vi.fn(async () => null),
        now,
        clock: () => new Date(now.getTime() + 1000),
      } as never;
      expect(
        await syncOrganizationToLegispro(provision.organizationId, deps),
      ).toMatchObject({ kind: "synced" });
      // A promoção do rascunho do LegisPro traz o jur.sij: sem a trava, o
      // teste ligaria o fornecedor pago.
      expect(sent[0]!.modules).toContain("processos");
      expect(sent[0]!.modules).not.toContain("sij");
      expect(sent[0]!.limits.sijOabs).toBeUndefined();

      // Concessão antiga: evento sem a marca (gravado antes da 074.2).
      await prisma.saasGrantEvent.create({
        data: {
          organizationId: provision.organizationId,
          productId,
          kind: "promotion_granted",
          payload: { offerVersionId: versionId },
          createdAt: new Date(now.getTime() + 5000),
        },
      });
      await syncOrganizationToLegispro(provision.organizationId, {
        ...(deps as object),
        clock: () => new Date(now.getTime() + 10_000),
      } as never);
      expect(sent[1]!.modules).toContain("sij");
    } finally {
      await clearPolicies();
    }
  });

  it("074.3 provision_trial: uma concessão de 7 dias, 2FA adiado, sem pacote, cobrança nem assinatura", async () => {
    await setPolicy(true, 7);
    try {
      const user = await pessoaTeste();
      const now = new Date("2026-12-16T13:00:00.000Z");
      const result = await completeFreeSignup({
        userId: user.id,
        action: "provision_trial",
        now,
      });
      expect(result).toMatchObject({
        kind: "provisioned",
        created: true,
        endsAt: "2026-12-23T13:00:00.000Z",
        organizationName: "Meu escritório",
      });
      const provision = await prisma.saasProvision.findUniqueOrThrow({
        where: {
          idempotencyKey: provisionIdempotencyKey(user.id, "erp_juridico"),
        },
      });
      const org = provision.organizationId;
      expect(
        await prisma.saasPromotionGrant.count({
          where: { organizationId: org },
        }),
      ).toBe(1);
      expect(
        await prisma.saasPackageAssignment.count({
          where: { organizationId: org },
        }),
      ).toBe(0);
      expect(
        await prisma.saasSubscription.count({ where: { organizationId: org } }),
      ).toBe(0);
      expect(
        await prisma.saasCharge.count({ where: { organizationId: org } }),
      ).toBe(0);
      const draft = await prisma.saasSignupDraft.findUniqueOrThrow({
        where: { userId: user.id },
      });
      expect(draft.twoFactorDeferredAt).not.toBeNull();
      expect(draft.consumedAt).not.toBeNull();
      expect(bridge.notify).toHaveBeenCalledWith(org);
      // Repetir (novo clique, reenvio) devolve o mesmo, sem outro benefício.
      const again = await completeFreeSignup({
        userId: user.id,
        action: "provision_trial",
        now: new Date("2026-12-17T13:00:00.000Z"),
      });
      expect(again).toMatchObject({
        created: false,
        endsAt: "2026-12-23T13:00:00.000Z",
      });
    } finally {
      await clearPolicies();
    }
  });

  it("074.3 dois provision_trial simultâneos: uma organização e um teste", async () => {
    await setPolicy(true, 7);
    try {
      const user = await pessoaTeste();
      const now = new Date();
      const [a, b] = await Promise.all([
        completeFreeSignup({ userId: user.id, action: "provision_trial", now }),
        completeFreeSignup({ userId: user.id, action: "provision_trial", now }),
      ]);
      const created = [a, b].filter(
        (r) => r.kind === "provisioned" && r.created,
      );
      expect(created).toHaveLength(1);
      const provision = await prisma.saasProvision.findUniqueOrThrow({
        where: {
          idempotencyKey: provisionIdempotencyKey(user.id, "erp_juridico"),
        },
      });
      expect(
        await prisma.saasPromotionGrant.count({
          where: { organizationId: provision.organizationId },
        }),
      ).toBe(1);
      expect(
        await prisma.tenantMembership.count({ where: { userId: user.id } }),
      ).toBe(1);
    } finally {
      await clearPolicies();
    }
  });

  it("074.3 política desligada depois do cadastro: 409 explicado e nada criado", async () => {
    await setPolicy(false, null);
    try {
      const user = await pessoaTeste();
      await expect(
        completeFreeSignup({
          userId: user.id,
          action: "provision_trial",
          now: new Date(),
        }),
      ).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining("Nada foi criado nem cobrado"),
      });
      expect(
        await prisma.saasProvision.count({
          where: {
            idempotencyKey: provisionIdempotencyKey(user.id, "erp_juridico"),
          },
        }),
      ).toBe(0);
      // "Assinar" é escolha explícita: o rascunho vira compra e segue.
      const bought = await completeFreeSignup({
        userId: user.id,
        action: "provision_checkout",
        now: new Date(),
      });
      expect(bought).toMatchObject({ kind: "provisioned", endsAt: null });
      expect(
        (
          await prisma.saasSignupDraft.findUniqueOrThrow({
            where: { userId: user.id },
          })
        ).intent,
      ).toBe("purchase");
    } finally {
      await clearPolicies();
    }
  });

  it("074.3 rascunho de compra não vira teste; rascunho de teste não passa pelo provision genérico", async () => {
    await setPolicy(true, 7);
    try {
      const compra = await pessoa("erp_juridico");
      await expect(
        completeFreeSignup({
          userId: compra.id,
          action: "provision_trial",
          now: new Date(),
        }),
      ).rejects.toMatchObject({ status: 403 });
      const teste = await pessoaTeste();
      await expect(
        completeFreeSignup({
          userId: teste.id,
          action: "provision",
          now: new Date(),
        }),
      ).rejects.toMatchObject({ status: 409 });
    } finally {
      await clearPolicies();
    }
  });

  it("074.3b preparando → pronto: marco gravado uma vez, atraso medido, fim do teste intacto", async () => {
    await setPolicy(true, 7);
    try {
      const user = await pessoaTeste();
      expect((await loadTrialOffice(user.id)).stage).toBe("needs_provision");
      const start = new Date();
      await completeFreeSignup({
        userId: user.id,
        action: "provision_trial",
        now: start,
      });
      const preparing = await loadTrialOffice(user.id);
      expect(preparing.stage).toBe("preparing");
      const endsAt = preparing.endsAt;
      expect(endsAt).toBe(
        new Date(start.getTime() + 7 * 86_400_000).toISOString(),
      );

      const provision = await prisma.saasProvision.findUniqueOrThrow({
        where: {
          idempotencyKey: provisionIdempotencyKey(user.id, "erp_juridico"),
        },
      });
      // A ponte respondeu 40 min depois: avisa a equipe, não mexe no teste.
      const late = new Date(start.getTime() + 40 * 60_000);
      expect(await recordOfficeReady(provision.organizationId, late)).toEqual({
        delayMs: 40 * 60_000,
        alert: true,
      });
      // Repetir (novo login, novo sync) não grava outro marco.
      expect(
        await recordOfficeReady(
          provision.organizationId,
          new Date(late.getTime() + 60_000),
        ),
      ).toBeNull();
      expect(
        await prisma.saasGrantEvent.count({
          where: {
            organizationId: provision.organizationId,
            kind: "legispro_office_ready",
          },
        }),
      ).toBe(1);
      const ready = await loadTrialOffice(user.id);
      expect(ready).toMatchObject({ stage: "ready", endsAt });
    } finally {
      await clearPolicies();
    }
  });

  it("074.3b tentar de novo chama a ponte e respeita o limite de 3 em 10 min", async () => {
    await setPolicy(true, 7);
    try {
      const user = await pessoaTeste();
      await prisma.rateLimitBucket.deleteMany({
        where: { key: `legispro-trial-retry:${user.id}` },
      });
      await completeFreeSignup({
        userId: user.id,
        action: "provision_trial",
        now: new Date(),
      });
      const sync = vi.fn(async () => undefined);
      for (let i = 0; i < 3; i++) {
        expect((await retryTrialOffice(user.id, sync)).kind).toBe("done");
      }
      expect((await retryTrialOffice(user.id, sync)).kind).toBe("rate_limited");
      expect(sync).toHaveBeenCalledTimes(3);
      // Conta de compra não usa esta tela.
      const compra = await pessoa("erp_juridico");
      expect((await retryTrialOffice(compra.id, sync)).kind).toBe(
        "not_applicable",
      );
    } finally {
      await clearPolicies();
    }
  });

  it("074.3d a ponte leva o fim do teste e só o booleano da data de nascimento", async () => {
    await setPolicy(true, 7);
    try {
      const user = await pessoaTeste();
      const now = new Date("2026-12-16T13:00:00.000Z");
      await completeFreeSignup({
        userId: user.id,
        action: "provision_trial",
        now,
      });
      const provision = await prisma.saasProvision.findUniqueOrThrow({
        where: {
          idempotencyKey: provisionIdempotencyKey(user.id, "erp_juridico"),
        },
      });
      const sent: {
        trialEndsAt?: string | null;
        owner: Record<string, unknown>;
      }[] = [];
      const push = vi.fn(async (_c: unknown, _slug: string, body: never) => {
        sent.push(body);
        return { kind: "ok", ownerCreated: true, ownerEmailSent: true };
      });
      const deps = {
        config: { url: "https://legispro.invalid", secret: "s".repeat(40) },
        push,
        pullFacts: vi.fn(async () => ({ kind: "unreachable" })),
        loadHiring: vi.fn(async () => null),
        now,
        clock: () => new Date(now.getTime() + 1000),
      } as never;
      expect(
        await syncOrganizationToLegispro(provision.organizationId, deps),
      ).toMatchObject({ kind: "synced" });
      expect(sent[0]!.trialEndsAt).toBe("2026-12-23T13:00:00.000Z");
      // Conta de teste não informou a data: só o booleano, nunca a data.
      expect(sent[0]!.owner.birthDateKnown).toBe(false);
      expect(sent[0]!.owner).not.toHaveProperty("birthDate");
    } finally {
      await clearPolicies();
    }
  });

  it("074.6 funil do teste: só contagens, uma vez por pessoa, etapas em sequência", async () => {
    await setPolicy(true, 7);
    try {
      // Janela só deste teste: os rascunhos dos testes anteriores ficam antes.
      await new Promise((resolve) => setTimeout(resolve, 50));
      const from = new Date();
      const so = await pessoaTeste();
      const confirmada = await pessoaTeste();
      const pronta = await pessoaTeste();
      await prisma.user.update({
        where: { id: so.id },
        data: { emailVerifiedAt: null },
      });
      for (const u of [confirmada, pronta]) {
        await completeFreeSignup({
          userId: u.id,
          action: "provision_trial",
          now: new Date(),
        });
      }
      const provision = await prisma.saasProvision.findUniqueOrThrow({
        where: {
          idempotencyKey: provisionIdempotencyKey(pronta.id, "erp_juridico"),
        },
      });
      await recordOfficeReady(provision.organizationId, new Date());
      const to = new Date(Date.now() + 1000);
      const counts = await loadTrialFunnel(prisma, { from, to });
      expect(counts).toEqual({
        signup_submitted: 3,
        email_confirmed: 2,
        trial_granted: 2,
        office_ready: 1,
      });
      expect(JSON.stringify(counts)).not.toMatch(/@/);
      // Feature-076.7: por origem (rascunho anterior à 076.7 = desconhecida).
      await prisma.saasSignupDraft.update({
        where: { userId: pronta.id },
        data: { signupVia: "google" },
      });
      await prisma.saasSignupDraft.update({
        where: { userId: confirmada.id },
        data: { signupVia: "password" },
      });
      const byOrigin = await loadTrialFunnelByOrigin(prisma, { from, to });
      expect(byOrigin.google).toEqual({
        signup_submitted: 1,
        email_confirmed: 1,
        trial_granted: 1,
        office_ready: 1,
      });
      expect(byOrigin.password.trial_granted).toBe(1);
      expect(byOrigin.unknown.signup_submitted).toBe(1);
      expect(byOrigin.microsoft.signup_submitted).toBe(0);
      // O banco só aceita a lista fechada.
      await expect(
        prisma.saasSignupDraft.update({
          where: { userId: so.id },
          data: { signupVia: "facebook" },
        }),
      ).rejects.toThrow(/check constraint|violates|23514/i);
    } finally {
      await clearPolicies();
    }
  });

  it("Adicionar produto com trial desligado vincula sem promoção; com 14 dias, 14", async () => {
    await setPolicy(false, null);
    try {
      const a = await organizacaoExistente();
      // 076.3: sem teste pela política, não por uso anterior.
      expect(await addLegisproToOrganization(a.user.id)).toEqual({
        created: true,
        organizationId: a.organizationId,
        trialAlreadyUsed: false,
      });
      expect(
        await prisma.saasOrganizationProduct.count({
          where: { organizationId: a.organizationId, productId },
        }),
      ).toBe(1);
      expect(
        await prisma.saasPromotionGrant.count({
          where: { organizationId: a.organizationId, productId },
        }),
      ).toBe(0);
    } finally {
      await clearPolicies();
    }
    await setPolicy(true, 14);
    try {
      const b = await organizacaoExistente();
      await addLegisproToOrganization(b.user.id, {
        now: new Date("2033-04-01T00:00:00.000Z"),
      });
      const grant = await prisma.saasPromotionGrant.findFirstOrThrow({
        where: { organizationId: b.organizationId, productId },
      });
      expect(grant.endsAt.getTime() - grant.startsAt.getTime()).toBe(
        14 * 24 * 60 * 60 * 1000,
      );
    } finally {
      await clearPolicies();
    }
  });
});

describe("acesso do produto depois do cadastro (048.5)", () => {
  async function accessAfterSignup(trialOff: boolean) {
    if (trialOff) {
      await prisma.saasTrialPolicy.create({
        data: {
          productId,
          enabled: false,
          actorUserId: "u-master",
          reason: "teste do acesso do produto",
        },
      });
    }
    try {
      const user = await pessoa("erp_juridico");
      await completeFreeSignup({
        userId: user.id,
        action: "provision",
        now: new Date("2033-03-01T12:00:00.000Z"),
      });
      const provision = await prisma.saasProvision.findUniqueOrThrow({
        where: {
          idempotencyKey: provisionIdempotencyKey(user.id, "erp_juridico"),
        },
      });
      return loadProductAccess(
        prisma,
        provision.organizationId,
        "erp_juridico",
        new Date("2033-03-02T12:00:00.000Z"),
      );
    } finally {
      await prisma.$transaction(async (tx) => {
        await enableLedgerCleanup(tx);
        await tx.saasTrialPolicy.deleteMany({ where: { productId } });
      });
    }
  }

  it("LegisPro nascido sem trial e sem pagar fica aguardando o pagamento", async () => {
    expect(await accessAfterSignup(true)).toBe("awaiting_payment");
  });

  it("LegisPro com trial segue ativo", async () => {
    expect(await accessAfterSignup(false)).toBe("active");
  });
});
