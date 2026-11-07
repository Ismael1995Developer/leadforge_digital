/**
 * Concessão Free do cadastro. Versão publicada só dentro deste teste.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-signup/provision.integration.test.ts --maxWorkers=1
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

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
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { POST } from "../../../../Front_End/src/app/api/auth/cadastro/concluir/route";
import { internalFlowOfferSnapshot } from "./internal-offer";
import { provisionIdempotencyKey } from "./key";
import { completeFreeSignup } from "./provision";

requireTestDatabaseUrl();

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
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    await tx.saasOfferRelease.deleteMany({ where: { productId } });
    await tx.saasProvision.deleteMany({ where: { productId } });
    await tx.saasGrantEvent.deleteMany({ where: { productId } });
    await tx.saasAddonGrant.deleteMany({ where: { productId } });
    await tx.saasPackageAssignment.deleteMany({ where: { productId } });
    await tx.saasPromotionGrant.deleteMany({ where: { productId } });
    await tx.saasOrganizationProduct.deleteMany({ where: { productId } });
    if (organizationIds.length > 0) {
      await tx.saasOrganization.deleteMany({
        where: { id: { in: organizationIds } },
      });
    }
    await tx.saasOfferVersion.deleteMany({ where: { productId } });
    await tx.saasModule.deleteMany({ where: { productId } });
    await tx.saasProduct.delete({ where: { id: productId } });
  });
}

beforeAll(async () => {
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

afterAll(async () => {
  await purge();
  if (userIds.length > 0) {
    await prisma.saasSignupDraft.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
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
    expect(await prisma.invoice.count()).toBe(invoicesBefore);
    expect(await prisma.payment.count()).toBe(paymentsBefore);
    expect(await prisma.tenant.count()).toBe(tenantsBefore);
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

  it("só versão publicada e de teste interno é liberada; preço aprovado e rascunho são recusados", async () => {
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
    // banco direto
    await expect(
      prisma.saasOfferRelease.create({
        data: {
          productId,
          offerVersionId: approved.id,
          status: "released",
          actorUserId: releaser,
          reason: "Tentativa direta no banco",
        },
      }),
    ).rejects.toThrow(/saas_release_stage_not_allowed/);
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
