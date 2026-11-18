/**
 * Feature-043 — o Master inclui o SIJ no Plus de um Legispro cuja oferta foi
 * publicada ANTES do SIJ existir no catálogo: o editor lista o módulo, a
 * publicação usa a definição-modelo e registra o módulo em `SaasModule`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  createTestMasterAdmin,
  enableLedgerCleanup,
} from "@backend/lib/saas-billing/ledger-test-support";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { getOfferDraft, publishNextOfferVersion } from "./offer-editing";
import { parseOfferSnapshot } from "./publication";
import { insertModule, insertProduct, publishOfferVersion } from "./repository";

requireTestDatabaseUrl();

const RUN = `m43${Date.now()}`;
let productId = "";
let baseVersionId = "";
let adminId = "";

const mod = (key: string) => ({
  key,
  features: ["x"],
  write: true,
  limits: {},
});

/** Oferta do Legispro como era antes da 043: sem jur.sij em lugar nenhum. */
function ofertaAntiga(): Prisma.InputJsonValue {
  return {
    packages: {
      free: [mod("jur.essencial")],
      plus: [mod("jur.essencial"), mod("jur.processos")],
      premium: [mod("jur.essencial"), mod("jur.processos")],
    },
    promotion: null,
    pricing: {
      stage: "internal_test",
      currency: "BRL",
      packages: {
        plus: { monthlyCents: 9900 },
        premium: { monthlyCents: 19900 },
      },
    },
  };
}

async function purge() {
  if (!productId) return;
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    await tx.saasOfferDraft.deleteMany({ where: { productId } });
    await tx.saasOfferVersion.deleteMany({ where: { productId } });
    await tx.saasModule.deleteMany({ where: { productId } });
    await tx.saasProduct.delete({ where: { id: productId } });
  });
}

beforeAll(async () => {
  const existing = await prisma.saasProduct.findUnique({
    where: { key: "erp_juridico" },
  });
  if (existing && !/^m(32|43)/.test(existing.name)) {
    throw new Error(
      "erp_juridico já existe fora dos testes. A suíte não publica essa linha.",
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
    ] as const) {
      await insertModule(tx, { productId: product.id, key, name });
    }
    await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: true,
      snapshot: ofertaAntiga(),
      now: new Date(),
    });
    return product.id;
  });
  baseVersionId = (
    await prisma.saasOfferVersion.findFirstOrThrow({
      where: { productId, versionNumber: 1 },
    })
  ).id;
  adminId = await createTestMasterAdmin(prisma, `${RUN}-admin`);
});

afterAll(async () => {
  await purge();
  if (adminId) await prisma.user.deleteMany({ where: { id: adminId } });
});

describe("SIJ por plano no editor de oferta (043)", () => {
  it("o editor oferece o SIJ, que nenhum plano da versão antiga tem", async () => {
    const draft = await getOfferDraft("erp_juridico");
    expect(draft.catalogModules.map((m) => m.moduleKey)).toContain("jur.sij");
    expect(draft.catalogModules.map((m) => m.moduleKey)).not.toContain(
      "jur.processos",
    );
  });

  it("publicar o SIJ no Plus registra o módulo e o põe só no Plus", async () => {
    const before = await prisma.saasModule.count({
      where: { productId, key: "jur.sij" },
    });
    expect(before).toBe(0);

    const published = await publishNextOfferVersion({
      productKey: "erp_juridico",
      actorId: adminId,
      baseVersionId,
      patch: { modules: { plus: { add: ["jur.sij"] } } },
      reason: "teste da Feature-043",
    });
    expect(published.versionNumber).toBe(2);

    expect(
      await prisma.saasModule.count({ where: { productId, key: "jur.sij" } }),
    ).toBe(1);
    const row = await prisma.saasOfferVersion.findUniqueOrThrow({
      where: { id: published.versionId },
    });
    const snapshot = parseOfferSnapshot(row.snapshot);
    expect(snapshot.packages.plus.map((m) => m.key)).toContain("jur.sij");
    expect(snapshot.packages.free.map((m) => m.key)).not.toContain("jur.sij");

    const draft = await getOfferDraft("erp_juridico");
    expect(draft.catalogModules.map((m) => m.moduleKey)).not.toContain(
      "jur.sij",
    );
  });
});
