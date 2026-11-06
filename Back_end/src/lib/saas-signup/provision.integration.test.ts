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
    await tx.$executeRaw`SELECT set_config('saas.maintenance', 'on', true)`;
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

  it("concede uma vez, repete sem mudar a data e não gera fatura", async () => {
    await prisma.$transaction((tx) =>
      publishOfferVersion(tx, {
        productId,
        versionNumber: 2,
        limitsApproved: true,
        snapshot: offerSnapshot(),
        now: new Date(),
      }),
    );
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
