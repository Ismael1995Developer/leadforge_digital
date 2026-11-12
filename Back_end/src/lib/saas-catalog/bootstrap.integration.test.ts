/**
 * Versão inicial do catálogo (Feature-023.1) em Postgres descartável.
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-catalog/bootstrap.integration.test.ts --maxWorkers=1
 *
 * Usa só `erp_juridico` e a apaga no fim: a suíte de provisionamento do Flow
 * falha se `leadforge_flow` sobrar no banco de teste.
 */

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { enableLedgerCleanup } from "@backend/lib/saas-billing/ledger-test-support";
import { INITIAL_OFFERS, ensureInitialOffer } from "./bootstrap";
import { parseOfferSnapshot } from "./publication";

requireTestDatabaseUrl();

let masterId = "";
let commonId = "";

async function purge() {
  const product = await prisma.saasProduct.findUnique({
    where: { key: "erp_juridico" },
    select: { id: true },
  });
  if (!product) return;
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    await tx.saasOfferVersion.deleteMany({ where: { productId: product.id } });
    await tx.saasModule.deleteMany({ where: { productId: product.id } });
    await tx.saasProduct.delete({ where: { id: product.id } });
  });
}

beforeAll(async () => {
  const existing = await prisma.saasProduct.findUnique({
    where: { key: "erp_juridico" },
    select: { id: true, name: true },
  });
  // Resto de uma execução interrompida deste mesmo teste; outro dono, não.
  if (existing && existing.name !== "Legispro") {
    throw new Error("erp_juridico já existe no banco de teste; limpe antes.");
  }
  await purge();
  const base = {
    password: "x",
    name: "Pessoa",
    role: "colaborador",
    kind: "HUMAN" as const,
    spaces: [],
  };
  const master = await prisma.user.create({
    data: {
      ...base,
      email: `${randomUUID()}@bootstrap.test`,
      isMasterAdmin: true,
      twoFactorEnabled: true,
    },
  });
  const common = await prisma.user.create({
    data: { ...base, email: `${randomUUID()}@bootstrap.test` },
  });
  masterId = master.id;
  commonId = common.id;
});

afterAll(async () => {
  await purge();
  await prisma.user.deleteMany({ where: { id: { in: [masterId, commonId] } } });
});

describe("ensureInitialOffer", () => {
  it("os dois snapshots iniciais são publicáveis", () => {
    for (const spec of Object.values(INITIAL_OFFERS)) {
      const snapshot = parseOfferSnapshot(spec.snapshot());
      expect(snapshot.packages.free.length).toBeGreaterThan(0);
      const modules = new Set(spec.modules.map((m) => m.key));
      for (const code of ["free", "plus", "premium"] as const) {
        for (const module of snapshot.packages[code]) {
          expect(modules.has(module.key)).toBe(true);
        }
      }
    }
  });

  it("recusa quem não é Master com 2FA", async () => {
    await expect(
      ensureInitialOffer({ productKey: "erp_juridico", actorId: commonId }),
    ).rejects.toThrow();
    expect(
      await prisma.saasProduct.findUnique({ where: { key: "erp_juridico" } }),
    ).toBeNull();
  });

  it("cria produto, módulos e v1 uma vez; a repetição não duplica", async () => {
    const first = await ensureInitialOffer({
      productKey: "erp_juridico",
      actorId: masterId,
    });
    expect(first).toEqual({ created: true, versionNumber: 1 });
    const second = await ensureInitialOffer({
      productKey: "erp_juridico",
      actorId: masterId,
    });
    expect(second).toEqual({ created: false, versionNumber: 1 });

    const product = await prisma.saasProduct.findUniqueOrThrow({
      where: { key: "erp_juridico" },
      include: { modules: true, versions: true },
    });
    expect(product.name).toBe("Legispro");
    expect(product.versions).toHaveLength(1);
    expect(product.versions[0].publishedAt).not.toBeNull();
    expect(product.modules).toHaveLength(
      INITIAL_OFFERS.erp_juridico.modules.length,
    );
  });

  it("chamadas simultâneas resultam em uma única v1", async () => {
    await purge();
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        ensureInitialOffer({ productKey: "erp_juridico", actorId: masterId }),
      ),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
    const count = await prisma.saasOfferVersion.count({
      where: { product: { key: "erp_juridico" } },
    });
    expect(count).toBe(1);
  });
});
