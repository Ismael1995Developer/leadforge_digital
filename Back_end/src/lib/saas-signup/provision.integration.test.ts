/**
 * Concessão Free do cadastro. Versão publicada só dentro deste teste.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-signup/provision.integration.test.ts --maxWorkers=1
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// 018.2: espiões das automações da agência e falha injetável do sincronizador.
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
vi.mock("@backend/lib/saas-crm/pipeline", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/saas-crm/pipeline")>();
  return {
    ...actual,
    ensureSaasGestaoPipeline: vi.fn(actual.ensureSaasGestaoPipeline),
  };
});

import { auth } from "@/auth";
import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { moduleByKey } from "@backend/lib/saas-catalog/resolve";
import { AuthorizedOrganizationScope } from "@backend/lib/saas-catalog/scope";
import {
  insertModule,
  insertProduct,
  loadEffectiveRights,
  publishOfferVersion,
} from "@backend/lib/saas-catalog/repository";
import {
  currentSignupRelease,
  releaseSignupVersion,
  withdrawSignupRelease,
} from "@backend/lib/saas-catalog/release";
import {
  createTestMasterAdmin,
  enableLedgerCleanup,
} from "@backend/lib/saas-billing/ledger-test-support";
import { requireAuth } from "@backend/lib/auth-guard";
import {
  organizationForTenant,
  organizationIdForUser,
} from "@backend/lib/client-hub/access";
import { provisionFreeOrganization } from "@backend/lib/saas-catalog/repository";
import { resolveActorTenancy } from "@backend/lib/tenant/actor-tenancy";
import { getDefaultTenantId } from "@backend/lib/tenant/default";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { enableTrialClaimsForTests } from "./trial-claim-test-support";
import { POST } from "../../../../Front_End/src/app/api/auth/cadastro/concluir/route";
import { internalFlowOfferSnapshot } from "./internal-offer";
import { provisionIdempotencyKey } from "./key";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import { ensureSaasGestaoPipeline } from "@backend/lib/saas-crm/pipeline";
import {
  syncAllOrganizationDeals,
  syncOrganizationDealSafe,
} from "@backend/lib/saas-crm/sync";
import { notifyDealAutomation } from "@backend/lib/crm/repository";
import { runDealIdleSweep } from "@backend/lib/crm/idle-sweep";
import { triggerAutomationsByType } from "@backend/lib/automacoes/repository";
import { sendMetaPurchaseForWonDeal } from "@backend/lib/tracking/crmPurchase";
import {
  DEAL_IDLE_AUTOMATION_TYPE,
  DEAL_WON_AUTOMATION_TYPE,
} from "@backend/lib/automacoes/types";
import {
  ensureOrganizationTenant,
  ORGANIZATION_OWNER_ROLE,
  ORGANIZATION_TENANT_EVENT,
  organizationTenantSlug,
} from "./organization-tenant";
import { completeFreeSignup } from "./provision";
import { TRIAL_CLAIMS_UNTRACKED_FOR_TESTS } from "@backend/lib/saas-signup/trial-claim-store";

requireTestDatabaseUrl();

let disableTrialClaims: (() => Promise<void>) | undefined;

const DAY = 24 * 60 * 60 * 1000;
const RUN = `m13${Date.now()}`;

let productId = "";
const userIds: string[] = [];
let invoicesBefore = 0;
let paymentsBefore = 0;
let tenantsBefore = 0;

function offerSnapshot(): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(internalFlowOfferSnapshot()));
}

async function pessoa(opts: { verified?: boolean; twoFactor?: boolean } = {}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@signup-free.test`,
      password: "x",
      name: "Pessoa Free",
      role: "colaborador",
      kind: "HUMAN",
      spaces: [],
      isMasterAdmin: false,
      emailVerifiedAt: opts.verified === false ? null : new Date(),
      twoFactorEnabled: opts.twoFactor === true,
    },
  });
  userIds.push(user.id);
  await prisma.saasSignupDraft.create({
    data: {
      userId: user.id,
      organizationName: `${RUN} oficina`,
      productKey: "leadforge_flow",
      twoFactorDeferredAt: opts.twoFactor ? null : new Date(),
    },
  });
  return user;
}

async function purge() {
  if (!productId) return;
  const bindings = await prisma.saasOrganizationProduct.findMany({
    where: { productId },
    select: { organizationId: true },
  });
  const organizationIds = [
    ...new Set(bindings.map((row) => row.organizationId)),
  ];
  // 017.2: cada organização provisionada tem um Tenant (FK RESTRICT): apaga-se
  // a organização primeiro e o tenant depois (os vínculos caem em cascata).
  const organizationTenants = await prisma.saasOrganization.findMany({
    where: { id: { in: organizationIds }, tenantId: { not: null } },
    select: { tenantId: true },
  });
  const tenantIdsToDrop = organizationTenants.flatMap((row) =>
    row.tenantId ? [row.tenantId] : [],
  );
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    // 018.2: o negócio do CRM "SaaS Gestão" referencia a organização (FK Restrict).
    await tx.deal.deleteMany({
      where: { saasOrganizationId: { in: organizationIds } },
    });
    await tx.saasOfferRelease.deleteMany({ where: { productId } });
    await tx.saasProvision.deleteMany({ where: { productId } });
    await tx.saasGrantEvent.deleteMany({ where: { productId } });
    await tx.saasAddonGrant.deleteMany({ where: { productId } });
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
    if (tenantIdsToDrop.length > 0) {
      await tx.tenant.deleteMany({ where: { id: { in: tenantIdsToDrop } } });
    }
    await tx.saasOfferVersion.deleteMany({ where: { productId } });
    await tx.saasModule.deleteMany({ where: { productId } });
    await tx.saasProduct.delete({ where: { id: productId } });
  });
}

beforeAll(async () => {
  // 076.3: sem segredo e sem a marca do backfill o teste fica indisponível.
  disableTrialClaims = await enableTrialClaimsForTests(prisma);
  const existing = await prisma.saasProduct.findUnique({
    where: { key: "leadforge_flow" },
  });
  if (existing && !existing.name.startsWith("m13")) {
    throw new Error(
      "leadforge_flow já existe fora deste teste. A suíte não publica essa linha.",
    );
  }
  if (existing) {
    productId = existing.id;
    await purge();
  }
  invoicesBefore = await prisma.invoice.count();
  paymentsBefore = await prisma.payment.count();
  tenantsBefore = await prisma.tenant.count();
  const seeded = await prisma.$transaction(async (tx) => {
    const product = await insertProduct(tx, {
      key: "leadforge_flow",
      name: `${RUN} Flow`,
    });
    for (const item of [
      ["flow.crm", "CRM"],
      ["flow.projetos", "Projetos"],
      ["flow.analytics", "Analytics"],
      ["flow.whatsapp", "WhatsApp"],
      ["flow.automacao", "Automação"],
    ] as const) {
      await insertModule(tx, {
        productId: product.id,
        key: item[0],
        name: item[1],
      });
    }
    await tx.saasOfferVersion.create({
      data: {
        productId: product.id,
        versionNumber: 1,
        limitsApproved: false,
        snapshot: offerSnapshot(),
      },
    });
    return product.id;
  });
  productId = seeded;
});

const extraTenantIds: string[] = [];
const bareOrganizationIds: string[] = [];

afterAll(async () => {
  await disableTrialClaims?.();
});

afterAll(async () => {
  await purge();
  if (bareOrganizationIds.length > 0) {
    await prisma.saasOrganization.deleteMany({
      where: { id: { in: bareOrganizationIds } },
    });
  }
  if (userIds.length > 0) {
    await prisma.saasSignupDraft.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  if (extraTenantIds.length > 0) {
    await prisma.tenant.deleteMany({ where: { id: { in: extraTenantIds } } });
  }
});

describe("completeFreeSignup", () => {
  it("versão não publicada não concede promoção", async () => {
    const user = await pessoa();
    await expect(
      completeFreeSignup({
        userId: user.id,
        action: "provision",
        now: new Date(),
      }),
    ).rejects.toMatchObject({ code: "LIMITS_NOT_APPROVED" });
    expect(
      await prisma.saasPromotionGrant.count({ where: { productId } }),
    ).toBe(0);
    expect(
      await prisma.saasOrganization.count({
        where: { name: { startsWith: RUN } },
      }),
    ).toBe(0);
  });

  it("e-mail pendente não cria promoção", async () => {
    const user = await pessoa({ verified: false, twoFactor: true });
    await expect(
      completeFreeSignup({
        userId: user.id,
        action: "provision",
        now: new Date(),
      }),
    ).rejects.toThrow("Confirme o e-mail");
    expect(
      await prisma.saasPromotionGrant.count({ where: { productId } }),
    ).toBe(0);
  });

  it("publicada mas não liberada, a versão não serve ao cadastro", async () => {
    const published = await prisma.$transaction((tx) =>
      publishOfferVersion(tx, {
        productId,
        versionNumber: 2,
        limitsApproved: true,
        snapshot: offerSnapshot(),
        now: new Date(),
      }),
    );
    expect(published.id).toBeTruthy();
    const user = await pessoa({ twoFactor: true });
    await expect(
      completeFreeSignup({
        userId: user.id,
        action: "provision",
        now: new Date(),
      }),
    ).rejects.toMatchObject({ code: "LIMITS_NOT_APPROVED" });
    expect(await currentSignupRelease(prisma, "leadforge_flow")).toBeNull();
  });

  it("concede uma vez, repete sem mudar a data e não gera fatura", async () => {
    const version = await prisma.saasOfferVersion.findFirstOrThrow({
      where: { productId, versionNumber: 2 },
    });
    await releaseAs(await admin("base"), version.id);
    const user = await pessoa({ twoFactor: true });
    const now = new Date("2033-03-01T12:00:00.000Z");
    const first = await completeFreeSignup({
      userId: user.id,
      action: "provision",
      now,
    });
    const second = await completeFreeSignup({
      userId: user.id,
      action: "provision",
      now: new Date("2034-01-01T00:00:00.000Z"),
    });
    expect(first.kind).toBe("provisioned");
    expect(second.kind).toBe("provisioned");
    if (first.kind !== "provisioned" || second.kind !== "provisioned") return;
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.endsAt).toBe(first.endsAt);
    // 033.C1: o rascunho é marcado como consumido na 1ª provisão e não muda depois.
    const draft = await prisma.saasSignupDraft.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(draft.consumedAt?.toISOString()).toBe(now.toISOString());
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
    // 017.2: a organização ganha o tenant próprio, e só ele (repetir não cria outro).
    expect(await prisma.tenant.count()).toBe(tenantsBefore + 1);
    expect(
      await prisma.saasPromotionGrant.count({ where: { productId } }),
    ).toBe(1);
  });

  it("depois do prazo o Free permanece e a promoção não se aplica", async () => {
    const user = await pessoa({ twoFactor: true });
    const granted = await completeFreeSignup({
      userId: user.id,
      action: "provision",
      now: new Date(Date.now() - 200 * DAY),
    });
    expect(granted.kind).toBe("provisioned");
    const provision = await prisma.saasProvision.findFirstOrThrow({
      where: { productId, organization: { name: `${RUN} oficina` } },
      orderBy: { createdAt: "desc" },
    });
    const rights = await loadEffectiveRights(
      prisma,
      AuthorizedOrganizationScope.fromLoadedRow({
        id: provision.organizationId,
      }),
      "leadforge_flow",
      { now: new Date() },
    );
    expect(rights.promotionApplies).toBe(false);
    expect(rights.paidPackageApplies).toBe(false);
    expect(rights.generatesInvoice).toBe(false);
    expect(moduleByKey(rights, "flow.crm")?.sources).toContain("free");
    expect(moduleByKey(rights, "flow.crm")?.sources).not.toContain("promotion");
  });

  it("o segundo adiamento recusa e não chama a concessão", async () => {
    const user = await pessoa({ twoFactor: false });
    await prisma.saasSignupDraft.update({
      where: { userId: user.id },
      data: { twoFactorDeferredAt: null },
    });
    const deferred = await completeFreeSignup({
      userId: user.id,
      action: "defer",
      now: new Date(),
    });
    expect(deferred).toEqual({ kind: "deferred" });
    await expect(
      completeFreeSignup({
        userId: user.id,
        action: "defer",
        now: new Date(),
      }),
    ).rejects.toThrow("O adiamento já foi usado.");
    expect(
      await prisma.saasProvision.count({
        where: {
          idempotencyKey: provisionIdempotencyKey(user.id, "leadforge_flow"),
        },
      }),
    ).toBe(0);
  });

  it("a rota autenticada ignora organizationId e usa o usuário da sessão", async () => {
    process.env.SAAS_PUBLIC_SIGNUP = "1";
    const user = await pessoa({ twoFactor: true });
    vi.mocked(auth).mockResolvedValue({
      user: { id: user.id, role: "colaborador" },
    } as never);
    const res = await POST(
      new NextRequest("http://localhost/api/auth/cadastro/concluir", {
        method: "POST",
        body: JSON.stringify({
          action: "provision",
          organizationId: "org-do-browser",
          endsAt: "1999-01-01T00:00:00.000Z",
        }),
      }),
    );
    expect(res.status).toBe(400);
    delete process.env.SAAS_PUBLIC_SIGNUP;
  });
});

// ---------------------------------------------------------------------------
// Feature-015.6.1: publicar não libera; só a versão liberada chega ao cadastro
// ---------------------------------------------------------------------------

async function releaseAs(
  actorUserId: string,
  offerVersionId: string,
  reason = "Liberação de teste da fundação 015.6.1",
) {
  return prisma.$transaction((tx) =>
    releaseSignupVersion(tx, {
      productKey: "leadforge_flow",
      offerVersionId,
      actorUserId,
      reason,
    }),
  );
}

async function publishVersion(
  versionNumber: number,
  extra: Record<string, unknown> = {},
) {
  return prisma.$transaction((tx) =>
    publishOfferVersion(tx, {
      productId,
      versionNumber,
      limitsApproved: true,
      snapshot: { ...(offerSnapshot() as object), ...extra },
      now: new Date(),
    }),
  );
}

async function provisionedVersionOf(userId: string) {
  const row = await prisma.saasProvision.findUniqueOrThrow({
    where: {
      idempotencyKey: provisionIdempotencyKey(userId, "leadforge_flow"),
    },
  });
  return row.offerVersionId;
}

async function admin(
  suffix: string,
  options?: Parameters<typeof createTestMasterAdmin>[2],
) {
  const id = await createTestMasterAdmin(prisma, `${RUN}-${suffix}`, options);
  userIds.push(id);
  return id;
}

async function signup() {
  const user = await pessoa({ twoFactor: true });
  const result = await completeFreeSignup({
    userId: user.id,
    action: "provision",
    now: new Date(),
  });
  return { user, result };
}

describe("liberação de versão para o cadastro (015.6.1)", () => {
  it("publicar uma versão mais nova não altera o cadastro", async () => {
    const releaser = await admin("rel-1");
    const v2 = await prisma.saasOfferVersion.findFirstOrThrow({
      where: { productId, versionNumber: 2 },
    });
    // v2 foi liberada no teste anterior? aqui a liberação é explícita
    await releaseAs(releaser, v2.id);
    const v3 = await publishVersion(3);
    const { user, result } = await signup();
    expect(result.kind).toBe("provisioned");
    expect(await provisionedVersionOf(user.id)).toBe(v2.id);
    expect(
      (await currentSignupRelease(prisma, "leadforge_flow"))?.offerVersionId,
    ).toBe(v2.id);
    expect(v3.id).not.toBe(v2.id);
  });

  it("liberar a mais nova só vale para quem chega depois; quem já entrou mantém a versão", async () => {
    const releaser = await admin("rel-2");
    const earlier = await signup();
    const earlierVersion = await provisionedVersionOf(earlier.user.id);
    const v3 = await prisma.saasOfferVersion.findFirstOrThrow({
      where: { productId, versionNumber: 3 },
    });
    await releaseAs(releaser, v3.id);
    const later = await signup();
    expect(await provisionedVersionOf(later.user.id)).toBe(v3.id);
    // repetir a conclusão de quem já entrou não troca a versão
    await completeFreeSignup({
      userId: earlier.user.id,
      action: "provision",
      now: new Date(),
    });
    expect(await provisionedVersionOf(earlier.user.id)).toBe(earlierVersion);
  });

  it("retirar a liberação fecha o cadastro para novos e não mexe em quem já tem conta", async () => {
    const releaser = await admin("rel-3");
    const before = await signup();
    await prisma.$transaction((tx) =>
      withdrawSignupRelease(tx, {
        productKey: "leadforge_flow",
        actorUserId: releaser,
        reason: "Retirada de teste da fundação 015.6.1",
      }),
    );
    expect(await currentSignupRelease(prisma, "leadforge_flow")).toBeNull();
    const fresh = await pessoa({ twoFactor: true });
    await expect(
      completeFreeSignup({
        userId: fresh.id,
        action: "provision",
        now: new Date(),
      }),
    ).rejects.toMatchObject({ code: "LIMITS_NOT_APPROVED" });
    expect(
      await prisma.saasProvision.count({
        where: {
          idempotencyKey: provisionIdempotencyKey(fresh.id, "leadforge_flow"),
        },
      }),
    ).toBe(0);
    // quem já foi provisionado repete sem erro e sem trocar a versão
    const again = await completeFreeSignup({
      userId: before.user.id,
      action: "provision",
      now: new Date(),
    });
    expect(again).toMatchObject({ kind: "provisioned", created: false });
    // nova liberação reabre
    const latest = await prisma.saasOfferVersion.findFirstOrThrow({
      where: { productId, versionNumber: 3 },
    });
    await releaseAs(releaser, latest.id);
    expect((await signup()).result.kind).toBe("provisioned");
  });

  it("só Master humano, ativo e com 2FA libera, com motivo escrito", async () => {
    const version = await prisma.saasOfferVersion.findFirstOrThrow({
      where: { productId, versionNumber: 3 },
    });
    const outsider = await pessoa({ twoFactor: true });
    const cases: [string, string][] = [
      ["usuário comum", outsider.id],
      ["Master sem 2FA", await admin("sem2fa", { twoFactor: false })],
      ["Master agente de IA", await admin("ia", { kind: "AI" })],
      ["Master inativo", await admin("inativo", { active: false })],
      ["usuário inexistente", "usuario-que-nao-existe"],
    ];
    for (const [label, actor] of cases) {
      await expect(releaseAs(actor, version.id), label).rejects.toMatchObject({
        code: "RELEASE_FORBIDDEN",
      });
    }
    const ok = await admin("ok");
    await expect(releaseAs(ok, version.id, "curto")).rejects.toMatchObject({
      code: "RELEASE_INVALID",
    });
    // o gatilho do banco manda mesmo sem passar pela função
    for (const actor of [
      outsider.id,
      await admin("sem2fa-sql", { twoFactor: false }),
    ]) {
      await expect(
        prisma.saasOfferRelease.create({
          data: {
            productId,
            offerVersionId: version.id,
            status: "released",
            actorUserId: actor,
            reason: "Tentativa direta no banco",
          },
        }),
      ).rejects.toThrow(/saas_release_actor_not_authorized/);
    }
  });

  it("só versão publicada é liberada; preço aprovado exige confirmação e rascunho é recusado", async () => {
    const releaser = await admin("rel-4");
    const draft = await prisma.saasOfferVersion.findFirstOrThrow({
      where: { productId, versionNumber: 1 },
    });
    await expect(releaseAs(releaser, draft.id)).rejects.toMatchObject({
      code: "LIMITS_NOT_APPROVED",
    });
    const approved = await publishVersion(4, {
      pricing: {
        stage: "approved",
        currency: "BRL",
        packages: { plus: { monthlyCents: 1000 } },
      },
    });
    await expect(releaseAs(releaser, approved.id)).rejects.toMatchObject({
      code: "RELEASE_INVALID",
    });
    // Com a confirmação comercial explícita (Feature-022.2) a liberação vale.
    await expect(
      prisma.$transaction((tx) =>
        releaseSignupVersion(tx, {
          productKey: "leadforge_flow",
          offerVersionId: approved.id,
          actorUserId: releaser,
          reason: "Liberação comercial confirmada",
          confirmCommercial: true,
        }),
      ),
    ).resolves.toMatchObject({ id: expect.any(String) });
    // banco direto: rascunho segue recusado
    await expect(
      prisma.saasOfferRelease.create({
        data: {
          productId,
          offerVersionId: draft.id,
          status: "released",
          actorUserId: releaser,
          reason: "Tentativa direta no banco",
        },
      }),
    ).rejects.toThrow(/saas_release_version_not_published/);
    await expect(
      prisma.saasOfferRelease.create({
        data: {
          productId,
          offerVersionId: "versao-que-nao-existe",
          status: "released",
          actorUserId: releaser,
          reason: "Tentativa direta no banco",
        },
      }),
    ).rejects.toThrow();

    const internal = await publishVersion(5, {
      pricing: {
        stage: "internal_test",
        currency: "BRL",
        packages: { plus: { monthlyCents: 1000 } },
      },
    });
    await expect(releaseAs(releaser, internal.id)).resolves.toMatchObject({
      seq: expect.any(Number),
    });
  });

  it("o registro de liberações só recebe inserção, nem com o parâmetro de manutenção", async () => {
    const row = await prisma.saasOfferRelease.findFirstOrThrow({
      where: { productId },
    });
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('saas.maintenance', 'on', true)`;
        await tx.$executeRawUnsafe(
          `DELETE FROM "SaasOfferRelease" WHERE "id" = $1`,
          row.id,
        );
      }),
    ).rejects.toThrow(/saas_ledger_immutable/);
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "SaasOfferRelease" SET "reason" = 'reescrito depois do fato' WHERE "id" = $1`,
        row.id,
      ),
    ).rejects.toThrow(/saas_ledger_immutable/);
    await expect(
      prisma.$executeRawUnsafe(`TRUNCATE TABLE "SaasOfferRelease"`),
    ).rejects.toThrow(/saas_ledger_immutable/);
  });

  it("liberações simultâneas e cadastro em paralelo sempre entregam uma versão inteira", async () => {
    const releaser = await admin("rel-5");
    const versions = await prisma.saasOfferVersion.findMany({
      where: { productId, versionNumber: { in: [2, 3] } },
    });
    const [a, b] = versions;
    // quem lê no meio da corrida pode ver a liberação anterior: é uma versão inteira
    const previous = await currentSignupRelease(prisma, "leadforge_flow");
    const user = await pessoa({ twoFactor: true });
    const [r1, r2, signed] = await Promise.all([
      releaseAs(releaser, a.id),
      releaseAs(releaser, b.id),
      completeFreeSignup({
        userId: user.id,
        action: "provision",
        now: new Date(),
      }),
    ]);
    expect(r1.seq).not.toBe(r2.seq);
    expect(signed.kind).toBe("provisioned");
    expect([previous?.offerVersionId, a.id, b.id]).toContain(
      await provisionedVersionOf(user.id),
    );
    const winner = r1.seq > r2.seq ? a.id : b.id;
    expect(
      (await currentSignupRelease(prisma, "leadforge_flow"))?.offerVersionId,
    ).toBe(winner);
  });
});

// ---------------------------------------------------------------------------
// Feature-017.2: tenant operacional por organização (D33)
// ---------------------------------------------------------------------------

async function ensureReleased() {
  if (await currentSignupRelease(prisma, "leadforge_flow")) return;
  const v2 = await prisma.saasOfferVersion.findFirstOrThrow({
    where: { productId, versionNumber: 2 },
  });
  await releaseAs(await admin(`rel-017-${randomUUID().slice(0, 6)}`), v2.id);
}

async function organizationOf(userId: string) {
  const provision = await prisma.saasProvision.findUniqueOrThrow({
    where: {
      idempotencyKey: provisionIdempotencyKey(userId, "leadforge_flow"),
    },
    select: { organizationId: true },
  });
  return prisma.saasOrganization.findUniqueOrThrow({
    where: { id: provision.organizationId },
    select: { id: true, name: true, tenantId: true },
  });
}

describe("tenant operacional da organização (017.2)", () => {
  it("a provisão cria um tenant próprio, o vínculo owner e nada mais", async () => {
    await ensureReleased();
    const agency = getDefaultTenantId();
    const agencyBefore = await prisma.tenant.findUnique({
      where: { id: agency },
    });
    const agencyMembersBefore = await prisma.tenantMembership.count({
      where: { tenantId: agency },
    });
    const tenantsStart = await prisma.tenant.count();
    const invoices = await prisma.invoice.count();
    const payments = await prisma.payment.count();

    const { user, result } = await signup();
    expect(result.kind).toBe("provisioned");
    const organization = await organizationOf(user.id);
    expect(organization.tenantId).toBeTruthy();

    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: organization.tenantId! },
    });
    expect(tenant).toMatchObject({
      slug: organizationTenantSlug(organization.id),
      name: organization.name,
      active: true,
      aiEnabled: false,
      aiAutoReplyEnabled: false,
      prospectScrapeEnabled: false,
    });
    expect(tenant.slug).not.toContain("oficina");

    const memberships = await prisma.tenantMembership.findMany({
      where: { tenantId: tenant.id },
    });
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({
      userId: user.id,
      role: ORGANIZATION_OWNER_ROLE,
      active: true,
    });

    // O titular não ganhou privilégio global nem vínculo com a agência.
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { role: true, isMasterAdmin: true, spaces: true },
    });
    expect(after).toEqual({
      role: "colaborador",
      isMasterAdmin: false,
      spaces: [],
    });
    expect(
      await prisma.tenantMembership.count({
        where: { userId: user.id, tenantId: agency },
      }),
    ).toBe(0);

    // Agência intacta; só um tenant novo; nenhum dinheiro.
    expect(await prisma.tenant.findUnique({ where: { id: agency } })).toEqual(
      agencyBefore,
    );
    expect(
      await prisma.tenantMembership.count({ where: { tenantId: agency } }),
    ).toBe(agencyMembersBefore);
    expect(await prisma.tenant.count()).toBe(tenantsStart + 1);
    expect(await prisma.invoice.count()).toBe(invoices);
    expect(await prisma.payment.count()).toBe(payments);

    // Trilha: um evento, só com o id do tenant.
    const events = await prisma.saasGrantEvent.findMany({
      where: {
        organizationId: organization.id,
        kind: ORGANIZATION_TENANT_EVENT,
      },
    });
    expect(events).toHaveLength(1);
    expect(events[0].payload).toEqual({ tenantId: tenant.id });
  });

  it("repetir a conclusão não cria outro tenant nem outro vínculo", async () => {
    await ensureReleased();
    const { user } = await signup();
    const first = await organizationOf(user.id);
    const tenantsStart = await prisma.tenant.count();
    const again = await completeFreeSignup({
      userId: user.id,
      action: "provision",
      now: new Date(),
    });
    expect(again.kind).toBe("provisioned");
    const second = await organizationOf(user.id);
    expect(second.tenantId).toBe(first.tenantId);
    expect(await prisma.tenant.count()).toBe(tenantsStart);
    expect(
      await prisma.tenantMembership.count({ where: { userId: user.id } }),
    ).toBe(1);
    expect(
      await prisma.saasGrantEvent.count({
        where: { organizationId: first.id, kind: ORGANIZATION_TENANT_EVENT },
      }),
    ).toBe(1);
  });

  it("conclusões simultâneas do mesmo titular geram um tenant e um vínculo", async () => {
    await ensureReleased();
    const user = await pessoa({ twoFactor: true });
    const tenantsStart = await prisma.tenant.count();
    const now = new Date();
    const results = await Promise.all([
      completeFreeSignup({ userId: user.id, action: "provision", now }),
      completeFreeSignup({ userId: user.id, action: "provision", now }),
    ]);
    expect(results.map((r) => r.kind)).toEqual(["provisioned", "provisioned"]);
    expect(
      results.filter((r) => r.kind === "provisioned" && r.created),
    ).toHaveLength(1);
    expect(await prisma.tenant.count()).toBe(tenantsStart + 1);
    expect(
      await prisma.tenantMembership.count({ where: { userId: user.id } }),
    ).toBe(1);
    expect((await organizationOf(user.id)).tenantId).toBeTruthy();
  });

  it("falha depois de criar o tenant desfaz tenant, vínculo e ligação", async () => {
    const user = await pessoa({ twoFactor: true });
    const organization = await prisma.saasOrganization.create({
      data: { name: `${RUN} rollback` },
    });
    bareOrganizationIds.push(organization.id);
    const tenantsStart = await prisma.tenant.count();
    await expect(
      prisma.$transaction(async (tx) => {
        const done = await ensureOrganizationTenant(tx, {
          organizationId: organization.id,
          userId: user.id,
        });
        expect(done.created).toBe(true);
        throw new Error("falha simulada depois do tenant");
      }),
    ).rejects.toThrow("falha simulada");
    expect(await prisma.tenant.count()).toBe(tenantsStart);
    expect(
      await prisma.tenantMembership.count({ where: { userId: user.id } }),
    ).toBe(0);
    expect(
      (
        await prisma.saasOrganization.findUniqueOrThrow({
          where: { id: organization.id },
        })
      ).tenantId,
    ).toBeNull();
  });

  it("titular que não pode ser dono recusa e a organização também é desfeita", async () => {
    await ensureReleased();
    const orgsStart = await prisma.saasOrganization.count();
    const tenantsStart = await prisma.tenant.count();

    const elevated = await pessoa({ twoFactor: true });
    await prisma.user.update({
      where: { id: elevated.id },
      data: { role: "admin" },
    });
    const withLink = await pessoa({ twoFactor: true });
    const outro = await prisma.tenant.create({
      data: { slug: `outro-${randomUUID()}`, name: "outro" },
    });
    extraTenantIds.push(outro.id);
    await prisma.tenantMembership.create({
      data: { tenantId: outro.id, userId: withLink.id, role: "member" },
    });
    // Os dois tenants criados acima não contam como da provisão.
    const tenantsAfterSetup = tenantsStart + 1;

    for (const u of [elevated, withLink]) {
      await expect(
        completeFreeSignup({
          userId: u.id,
          action: "provision",
          now: new Date(),
        }),
      ).rejects.toMatchObject({ status: 403 });
      expect(
        await prisma.saasProvision.count({
          where: {
            idempotencyKey: provisionIdempotencyKey(u.id, "leadforge_flow"),
          },
        }),
      ).toBe(0);
    }
    expect(await prisma.saasOrganization.count()).toBe(orgsStart);
    expect(await prisma.tenant.count()).toBe(tenantsAfterSetup);
  });

  it("organização provisionada antes da 017.2 recebe o tenant quando o titular repete", async () => {
    await ensureReleased();
    const user = await pessoa({ twoFactor: true });
    const release = await currentSignupRelease(prisma, "leadforge_flow");
    // Caminho antigo: organização e concessão, sem tenant.
    await prisma.$transaction((tx) =>
      provisionFreeOrganization(tx, {
        trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
        name: `${RUN} antiga`,
        productKey: "leadforge_flow",
        offerVersionId: release!.offerVersionId,
        idempotencyKey: provisionIdempotencyKey(user.id, "leadforge_flow"),
        now: new Date(),
      }),
    );
    const before = await organizationOf(user.id);
    expect(before.tenantId).toBeNull();
    expect(await organizationForTenant("tenant-inexistente")).toBeNull();

    const result = await completeFreeSignup({
      userId: user.id,
      action: "provision",
      now: new Date(),
    });
    expect(result).toMatchObject({ kind: "provisioned", created: false });
    const after = await organizationOf(user.id);
    expect(after.id).toBe(before.id);
    expect(after.tenantId).toBeTruthy();
  });

  it("A, B e agência: cada titular é só do próprio tenant e o Hub segue achando a organização", async () => {
    await ensureReleased();
    const a = await signup();
    const b = await signup();
    const orgA = await organizationOf(a.user.id);
    const orgB = await organizationOf(b.user.id);
    expect(orgA.tenantId).not.toBe(orgB.tenantId);

    const ra = await resolveActorTenancy({ id: a.user.id, via: "session" });
    const rb = await resolveActorTenancy({ id: b.user.id, via: "session" });
    expect(ra).toMatchObject({ kind: "tenant", tenantId: orgA.tenantId });
    expect(rb).toMatchObject({ kind: "tenant", tenantId: orgB.tenantId });

    // A organização se acha pelo tenant, para qualquer membro; Hub inalterado.
    expect(await organizationForTenant(orgA.tenantId!)).toEqual({
      id: orgA.id,
      name: orgA.name,
    });
    expect(await organizationIdForUser(a.user.id)).toEqual({
      id: orgA.id,
      name: orgA.name,
    });
    expect(await organizationForTenant(orgB.tenantId!)).toEqual({
      id: orgB.id,
      name: orgB.name,
    });

    // Dados por tenant + espaço: o negócio de A não aparece para B nem na agência.
    const deal = await prisma.deal.create({
      data: {
        tenantId: orgA.tenantId!,
        space: "marketing",
        title: `${RUN} negocio de A`,
      },
    });
    try {
      const visibleTo = (tenantId: string) =>
        prisma.deal.count({
          where: {
            tenantId,
            space: "marketing",
            title: `${RUN} negocio de A`,
          },
        });
      expect(await visibleTo(orgA.tenantId!)).toBe(1);
      expect(await visibleTo(orgB.tenantId!)).toBe(0);
      expect(await visibleTo(getDefaultTenantId())).toBe(0);
    } finally {
      await prisma.deal.delete({ where: { id: deal.id } });
    }
  });

  it("o titular provisionado continua negado em rota de agência (I.2, B2)", async () => {
    await ensureReleased();
    const { user } = await signup();
    vi.mocked(auth).mockResolvedValue({
      user: { id: user.id, role: "colaborador" },
    } as never);
    try {
      await expect(requireAuth()).rejects.toMatchObject({ status: 403 });
    } finally {
      vi.mocked(auth).mockReset();
    }
  });

  it("a resposta da rota não expõe tenant nem slug", async () => {
    await ensureReleased();
    process.env.SAAS_PUBLIC_SIGNUP = "1";
    try {
      const user = await pessoa({ twoFactor: true });
      vi.mocked(auth).mockResolvedValue({
        user: { id: user.id, role: "colaborador" },
      } as never);
      const res = await POST(
        new NextRequest("http://localhost/api/auth/cadastro/concluir", {
          method: "POST",
          body: JSON.stringify({ action: "provision" }),
        }),
      );
      expect(res.status).toBe(200);
      const text = JSON.stringify(await res.json());
      const organization = await organizationOf(user.id);
      expect(text).not.toContain(organization.tenantId!);
      expect(text).not.toContain("org-");
    } finally {
      delete process.env.SAAS_PUBLIC_SIGNUP;
      vi.mocked(auth).mockReset();
    }
  });
});

// ── 018.2 — CRM "SaaS Gestão" ──────────────────────────────────────────────

const AGENCY = { tenantId: AGENCY_CRM_TENANT_ID, space: AGENCY_CRM_SPACE };

function dealsOf(organizationId: string) {
  return prisma.deal.findMany({
    where: { ...AGENCY, saasOrganizationId: organizationId },
    include: { pipelineStage: true, pipeline: true },
  });
}

describe("CRM SaaS Gestão — negócio por organização (018.2)", () => {
  it("a provisão cria um único negócio em Free ativo, ligado à organização, sem automação nem cobrança", async () => {
    await ensureReleased();
    vi.mocked(triggerAutomationsByType).mockClear();
    vi.mocked(sendMetaPurchaseForWonDeal).mockClear();
    const invoices = await prisma.invoice.count();
    const payments = await prisma.payment.count();

    const { user } = await signup();
    const org = await organizationOf(user.id);
    const deals = await dealsOf(org.id);

    expect(deals).toHaveLength(1);
    const deal = deals[0]!;
    expect(deal.pipeline?.name).toBe("SaaS Gestão");
    expect(deal.pipelineStage?.slug).toBe("saas_free_ativo");
    expect(deal.stage).toBe("CONTACTED");
    expect(deal.source).toBe("saas-signup");
    expect(deal.title).toBe(`${org.name} — SaaS`);
    expect(deal.deletedAt).toBeNull();
    // Nada da agência é acionado e nenhum dinheiro é criado.
    expect(triggerAutomationsByType).not.toHaveBeenCalled();
    expect(sendMetaPurchaseForWonDeal).not.toHaveBeenCalled();
    expect(await prisma.invoice.count()).toBe(invoices);
    expect(await prisma.payment.count()).toBe(payments);
  });

  it("repetir a provisão e sincronizar em paralelo não duplica negócio nem pipeline", async () => {
    await ensureReleased();
    const { user } = await signup();
    const org = await organizationOf(user.id);

    await completeFreeSignup({
      userId: user.id,
      action: "provision",
      now: new Date(),
    });
    // 3 (não 5): o pool do CI tem 3 conexões.
    await Promise.all([1, 2, 3].map(() => syncOrganizationDealSafe(org.id)));

    expect(await dealsOf(org.id)).toHaveLength(1);
    expect(
      await prisma.pipeline.count({
        where: { ...AGENCY, name: "SaaS Gestão" },
      }),
    ).toBe(1);
  });

  it("a etapa segue os fatos: Plus, depois Cancelada, e sem mudança não gera evento", async () => {
    await ensureReleased();
    const { user } = await signup();
    const org = await organizationOf(user.id);
    const bound = await prisma.saasOrganizationProduct.findFirstOrThrow({
      where: { organizationId: org.id, productId },
    });
    const base = {
      organizationId: org.id,
      productId,
      offerVersionId: bound.offerVersionId,
      packageCode: "plus" as const,
      periodEndsAt: null,
      simulated: true,
    };
    const eventos = (dealId: string) =>
      prisma.commercialFlowEvent.count({ where: { dealId } });

    await prisma.saasPackageAssignment.create({
      data: {
        ...base,
        standing: "active",
        createdAt: new Date(Date.now() + 1_000),
      },
    });
    const plus = await syncOrganizationDealSafe(org.id);
    expect(plus).toMatchObject({
      kind: "synced",
      stage: "saas_plus",
      changed: true,
    });
    let [deal] = await dealsOf(org.id);
    expect(deal!.stage).toBe("WON");
    expect(deal!.wonAt).not.toBeNull();
    const aposPlus = await eventos(deal!.id);

    // Sem mudança nos fatos: nada novo na trilha.
    expect(await syncOrganizationDealSafe(org.id)).toMatchObject({
      changed: false,
    });
    expect(await eventos(deal!.id)).toBe(aposPlus);

    await prisma.saasPackageAssignment.create({
      data: {
        ...base,
        standing: "ended",
        createdAt: new Date(Date.now() + 2_000),
      },
    });
    await syncOrganizationDealSafe(org.id);
    [deal] = await dealsOf(org.id);
    expect(deal!.pipelineStage?.slug).toBe("saas_cancelada");
    expect(deal!.stage).toBe("LOST");
    expect(deal!.lostAt).not.toBeNull();
    expect(await eventos(deal!.id)).toBeGreaterThan(aposPlus);
    // A organização continua existindo: o CRM nunca apaga nada dela.
    expect(await prisma.saasOrganization.count({ where: { id: org.id } })).toBe(
      1,
    );
  });

  it("falha do sincronizador não derruba a provisão: fica na trilha e o backfill repara", async () => {
    await ensureReleased();
    vi.mocked(ensureSaasGestaoPipeline).mockRejectedValueOnce(
      new Error("falha simulada"),
    );
    const user = await pessoa({ twoFactor: true });

    const result = await completeFreeSignup({
      userId: user.id,
      action: "provision",
      now: new Date(),
    });
    expect(result.kind).toBe("provisioned");
    const org = await organizationOf(user.id);
    expect(org.tenantId).not.toBeNull();
    expect(await dealsOf(org.id)).toHaveLength(0);
    expect(
      await prisma.commercialFlowEvent.count({
        where: {
          ...AGENCY,
          type: "saas.crm_sync_failed",
          metadata: { path: ["organizationId"], equals: org.id },
        },
      }),
    ).toBe(1);

    const backfill = await syncAllOrganizationDeals({
      organizationIds: [org.id],
    });
    expect(backfill).toMatchObject({ total: 1, created: 1, failed: 0 });
    expect(await dealsOf(org.id)).toHaveLength(1);
  });

  it("organização inexistente é ignorada, sem negócio e sem erro", async () => {
    expect(await syncOrganizationDealSafe("nao-existe")).toEqual({
      kind: "skipped",
      reason: "organization_not_found",
    });
  });
});

describe("CRM SaaS Gestão — nunca aciona a agência (018.2)", () => {
  it("ganho de negócio SaaS não dispara n8n nem Meta; o de um negócio comum dispara", async () => {
    await ensureReleased();
    const { user } = await signup();
    const org = await organizationOf(user.id);
    const [saas] = await dealsOf(org.id);
    const comum = await prisma.deal.create({
      data: { ...AGENCY, title: `${RUN} comum` },
    });
    vi.mocked(triggerAutomationsByType).mockClear();
    vi.mocked(sendMetaPurchaseForWonDeal).mockClear();
    try {
      await notifyDealAutomation("marketing", DEAL_WON_AUTOMATION_TYPE, {
        id: saas!.id,
        title: saas!.title,
      });
      expect(triggerAutomationsByType).not.toHaveBeenCalled();
      expect(sendMetaPurchaseForWonDeal).not.toHaveBeenCalled();

      // Controle: o mesmo caminho para um negócio comum continua acionando.
      await notifyDealAutomation("marketing", DEAL_WON_AUTOMATION_TYPE, {
        id: comum.id,
        title: comum.title,
      });
      expect(triggerAutomationsByType).toHaveBeenCalledTimes(1);
      expect(sendMetaPurchaseForWonDeal).toHaveBeenCalledWith(comum.id);
    } finally {
      await prisma.deal.delete({ where: { id: comum.id } });
    }
  });

  it("a varredura de negócios parados ignora o negócio SaaS e continua avisando o comum", async () => {
    await ensureReleased();
    const { user } = await signup();
    const org = await organizationOf(user.id);
    const [saas] = await dealsOf(org.id);
    const comum = await prisma.deal.create({
      data: { ...AGENCY, title: `${RUN} parado`, stage: "NEW_LEAD" },
    });
    // Os dois parados há 40 dias, em lead novo (o critério mais curto do Radar).
    await prisma.$executeRaw`UPDATE "Deal" SET "stage" = 'NEW_LEAD', "updatedAt" = now() - interval '40 days' WHERE "id" IN (${saas!.id}, ${comum.id})`;
    vi.mocked(triggerAutomationsByType).mockClear();
    try {
      await runDealIdleSweep();
      const ids = vi
        .mocked(triggerAutomationsByType)
        .mock.calls.filter(([, type]) => type === DEAL_IDLE_AUTOMATION_TYPE)
        .map(([, , payload]) => (payload as { dealId: string }).dealId);
      expect(ids).toContain(comum.id);
      expect(ids).not.toContain(saas!.id);
    } finally {
      await prisma.deal.delete({ where: { id: comum.id } });
    }
  });
});
