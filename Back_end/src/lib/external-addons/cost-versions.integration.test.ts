/**
 * Feature-068.2 (E1) — vigência do custo no banco de teste: gravação pela
 * criação/edição do recurso, concorrência e as guardas do banco (FK composta,
 * sem sobreposição, append-only, CHECK).
 */
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
  };
});

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { ensureBoltenExternalAddons, BOLTEN_CATALOG } from "./bolten-catalog";
import { createExternalAddon, updateExternalAddon } from "./repository";
import { getCostVersionAt, listCostVersions } from "./cost-versions-repository";

const SCOPE = { tenantId: "leadforge", space: "marketing" };
const addonIds: string[] = [];
const boltenTenants: string[] = [];

beforeAll(() => requireTestDatabaseUrl());

afterAll(async () => {
  const bolten = await prisma.externalAddon.findMany({
    where: { tenantId: { in: boltenTenants } },
    select: { id: true },
  });
  const ids = [...addonIds, ...bolten.map((row) => row.id)];
  await prisma.externalAddonCostVersion.deleteMany({
    where: { externalAddonId: { in: ids } },
  });
  await prisma.externalAddon.deleteMany({ where: { id: { in: ids } } });
});

async function createAddon(actorId: string | null = "user-e1") {
  const suffix = randomUUID();
  const addon = await createExternalAddon(
    {
      internalName: `Provider ${suffix}`,
      commercialName: `Recurso ${suffix}`,
      slug: `recurso-${suffix}`,
      description: null,
      provider: "TEST_PROVIDER",
      featureKey: `test.${suffix}`,
      active: true,
      costAmount: 10,
      costCurrency: "BRL",
      exchangeRateToBRL: 1,
      costBillingMode: "PER_UNIT_MONTHLY",
      targetMarginPercent: 30,
      manualSalePrice: null,
      saleBillingPeriod: "MONTHLY",
    },
    actorId,
  );
  addonIds.push(addon.id);
  return addon;
}

const rowsOf = (externalAddonId: string) =>
  prisma.externalAddonCostVersion.findMany({
    where: { externalAddonId },
    orderBy: { effectiveFrom: "asc" },
  });

describe("vigência gravada pelo fluxo do recurso", () => {
  it("criar o recurso abre UMA vigência CREATE com quem criou", async () => {
    const before = new Date();
    const addon = await createAddon("user-criador");
    const rows = await rowsOf(addon.id);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      tenantId: "leadforge",
      space: "marketing",
      source: "CREATE",
      createdById: "user-criador",
      costBillingMode: "PER_UNIT_MONTHLY",
      effectiveTo: null,
    });
    expect(Number(rows[0].costAmount)).toBe(10);
    expect(rows[0].effectiveFrom.getTime()).toBeGreaterThanOrEqual(
      before.getTime() - 1000,
    );
  });

  it("editar sem mudar o custo não abre vigência", async () => {
    const addon = await createAddon();
    await updateExternalAddon(addon.id, { commercialName: "Outro nome" });
    await updateExternalAddon(addon.id, { costAmount: 10 });
    expect(await rowsOf(addon.id)).toHaveLength(1);
  });

  it("mudar o custo fecha a aberta e abre EDIT contígua, com o autor", async () => {
    const addon = await createAddon();
    const [first] = await rowsOf(addon.id);
    await updateExternalAddon(addon.id, { costAmount: 12.5 }, "user-editor");
    const rows = await rowsOf(addon.id);

    expect(rows).toHaveLength(2);
    expect(rows[0].id).toBe(first.id);
    expect(rows[0].effectiveTo).toEqual(rows[1].effectiveFrom);
    expect(rows[1]).toMatchObject({
      source: "EDIT",
      createdById: "user-editor",
      effectiveTo: null,
    });
    expect(Number(rows[1].costAmount)).toBe(12.5);
    // Valor congelado da vigência antiga não mudou.
    expect(Number(rows[0].costAmount)).toBe(10);
  });

  it("leitura por instante: antes da 1ª vigência é desconhecido (null)", async () => {
    const addon = await createAddon();
    const [first] = await rowsOf(addon.id);
    await updateExternalAddon(addon.id, { costAmount: 20 });
    const rows = await rowsOf(addon.id);

    const beforeAny = new Date(first.effectiveFrom.getTime() - 1);
    expect(await getCostVersionAt(SCOPE, addon.id, beforeAny)).toBeNull();
    expect(
      (await getCostVersionAt(SCOPE, addon.id, first.effectiveFrom))
        ?.costAmount,
    ).toBe(10);
    expect(
      (await getCostVersionAt(SCOPE, addon.id, rows[1].effectiveFrom))
        ?.costAmount,
    ).toBe(20);
  });

  it("isolamento: outro espaço não enxerga as vigências", async () => {
    const addon = await createAddon();
    expect(await listCostVersions(SCOPE, addon.id)).toHaveLength(1);
    expect(
      await listCostVersions({ ...SCOPE, space: "myfamily" }, addon.id),
    ).toEqual([]);
    expect(
      await getCostVersionAt(
        { tenantId: "outro-tenant", space: "marketing" },
        addon.id,
        new Date(),
      ),
    ).toBeNull();
  });

  it("edições concorrentes: uma só aberta, sem sobreposição, igual ao recurso final", async () => {
    const addon = await createAddon();
    await Promise.all(
      [11, 12, 13, 14, 15].map((costAmount) =>
        updateExternalAddon(addon.id, { costAmount }),
      ),
    );
    const rows = await rowsOf(addon.id);
    const final = await prisma.externalAddon.findUniqueOrThrow({
      where: { id: addon.id },
    });

    expect(rows.filter((row) => row.effectiveTo === null)).toHaveLength(1);
    for (let i = 1; i < rows.length; i += 1) {
      expect(rows[i - 1].effectiveTo).toEqual(rows[i].effectiveFrom);
    }
    expect(Number(rows[rows.length - 1].costAmount)).toBe(
      Number(final.costAmount),
    );
  });

  it("recurso sem vigência (anterior à 068.2): a edição abre uma a partir de agora", async () => {
    const suffix = randomUUID();
    const legacy = await prisma.externalAddon.create({
      data: {
        internalName: `Legado ${suffix}`,
        commercialName: `Legado ${suffix}`,
        slug: `legado-${suffix}`,
        provider: "TEST_PROVIDER",
        featureKey: `legado.${suffix}`,
        costAmount: 7,
        costBillingMode: "MONTHLY_FIXED",
        targetMarginPercent: 30,
        suggestedPrice: 10,
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    });
    addonIds.push(legacy.id);
    const before = new Date();
    await updateExternalAddon(legacy.id, { commercialName: "Renomeado" });
    const rows = await rowsOf(legacy.id);

    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("EDIT");
    // Nunca desde o createdAt: sem preço histórico presumido.
    expect(rows[0].effectiveFrom.getTime()).toBeGreaterThanOrEqual(
      before.getTime() - 1000,
    );
  });

  it("catálogo Bolten cria cada recurso com vigência CREATE sem autor", async () => {
    const tenantId = `tenant-e1-${randomUUID()}`;
    boltenTenants.push(tenantId);
    await ensureBoltenExternalAddons(prisma, { tenantId, space: "marketing" });
    const rows = await prisma.externalAddonCostVersion.findMany({
      where: { tenantId },
    });
    expect(rows).toHaveLength(BOLTEN_CATALOG.length);
    expect(
      rows.every(
        (row) =>
          row.source === "CREATE" &&
          row.createdById === null &&
          row.effectiveTo === null,
      ),
    ).toBe(true);
  });
});

describe("guardas do banco", () => {
  async function openVersionOf(addonId: string) {
    return prisma.externalAddonCostVersion.findFirstOrThrow({
      where: { externalAddonId: addonId, effectiveTo: null },
    });
  }

  function versionData(
    addonId: string,
    effectiveFrom: Date,
    effectiveTo: Date | null = null,
  ) {
    return {
      tenantId: "leadforge",
      space: "marketing",
      externalAddonId: addonId,
      costAmount: 1,
      costCurrency: "BRL",
      exchangeRateToBRL: 1,
      costBillingMode: "PER_UNIT_MONTHLY" as const,
      effectiveFrom,
      effectiveTo,
      source: "EDIT" as const,
    };
  }

  it("recusa vigência que sobrepõe outra (inclusive fechada no passado)", async () => {
    const addon = await createAddon();
    const open = await openVersionOf(addon.id);
    // Segunda aberta, começando depois da aberta.
    await expect(
      prisma.externalAddonCostVersion.create({
        data: versionData(
          addon.id,
          new Date(open.effectiveFrom.getTime() + 60_000),
        ),
      }),
    ).rejects.toThrow();
    // Fechada que entra no meio da aberta.
    await expect(
      prisma.externalAddonCostVersion.create({
        data: versionData(
          addon.id,
          new Date(open.effectiveFrom.getTime() - 60_000),
          new Date(open.effectiveFrom.getTime() + 1),
        ),
      }),
    ).rejects.toThrow();
  });

  it("aceita vigência fechada ANTES da primeira (lacuna explícita, sem sobreposição)", async () => {
    const addon = await createAddon();
    const open = await openVersionOf(addon.id);
    const created = await prisma.externalAddonCostVersion.create({
      data: versionData(
        addon.id,
        new Date(open.effectiveFrom.getTime() - 120_000),
        new Date(open.effectiveFrom.getTime() - 60_000),
      ),
    });
    expect(created.id).toBeTruthy();
  });

  it("append-only: valor não muda e vigência fechada é imutável", async () => {
    const addon = await createAddon();
    const open = await openVersionOf(addon.id);
    await expect(
      prisma.externalAddonCostVersion.update({
        where: { id: open.id },
        data: { costAmount: 999 },
      }),
    ).rejects.toThrow(/só o fechamento/);
    await updateExternalAddon(addon.id, { costAmount: 30 });
    await expect(
      prisma.externalAddonCostVersion.update({
        where: { id: open.id },
        data: { effectiveTo: new Date("2099-01-01T00:00:00Z") },
      }),
    ).rejects.toThrow(/fechada é imutável/);
  });

  it("CHECK: fim precisa ser depois do início", async () => {
    const addon = await createAddon();
    const open = await openVersionOf(addon.id);
    await expect(
      prisma.externalAddonCostVersion.update({
        where: { id: open.id },
        data: { effectiveTo: open.effectiveFrom },
      }),
    ).rejects.toThrow();
  });

  it("FK composta: vigência não aponta para recurso de outro tenant ou espaço", async () => {
    const addon = await createAddon();
    const far = new Date("2099-01-01T00:00:00Z");
    await expect(
      prisma.externalAddonCostVersion.create({
        data: { ...versionData(addon.id, far), space: "myfamily" },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.externalAddonCostVersion.create({
        data: { ...versionData(addon.id, far), tenantId: "outro-tenant" },
      }),
    ).rejects.toThrow();
  });

  it("recurso com histórico de custo não pode ser apagado (Restrict)", async () => {
    const addon = await createAddon();
    await expect(
      prisma.externalAddon.delete({ where: { id: addon.id } }),
    ).rejects.toThrow();
  });
});
