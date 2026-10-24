/**
 * `listPublicSitePackages({ slugs })` (PR 5A.11) contra o Postgres de teste:
 * a página de produto lê só os planos que a configuração aponta, só os ativos
 * e só do tenant/espaço públicos — e nunca devolve campo administrativo nem
 * nome de fornecedor.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { listPublicSitePackages } from "./repository";

const created: string[] = [];

beforeAll(() => requireTestDatabaseUrl());
afterEach(async () => {
  await prisma.sitePackage.deleteMany({ where: { id: { in: created } } });
  created.length = 0;
});

async function pkg(
  slug: string,
  over: Record<string, unknown> = {},
): Promise<string> {
  const row = await prisma.sitePackage.create({
    data: {
      tenantId: "leadforge",
      space: "marketing",
      category: "WHATSAPP_IA",
      name: `Plano ${slug}`,
      slug,
      ctaLabel: "Começar",
      priceOverride: 99,
      ...over,
    },
  });
  created.push(row.id);
  return row.id;
}

describe("listPublicSitePackages — slugs", () => {
  it("devolve só os pacotes pedidos, ativos, do tenant e espaço públicos", async () => {
    const u = randomUUID().slice(0, 8);
    await pkg(`crm-start-${u}`);
    await pkg(`crm-pro-${u}`);
    await pkg(`outro-${u}`);
    await pkg(`crm-inativo-${u}`, { active: false });
    await pkg(`crm-solar-${u}`, { space: "solar" });
    await pkg(`crm-apagado-${u}`, { deletedAt: new Date() });

    const got = await listPublicSitePackages({
      slugs: [
        `crm-start-${u}`,
        `crm-pro-${u}`,
        `crm-inativo-${u}`,
        `crm-solar-${u}`,
        `crm-apagado-${u}`,
        `nao-existe-${u}`,
      ],
    });
    expect(got.map((p) => p.slug).sort()).toEqual([
      `crm-pro-${u}`,
      `crm-start-${u}`,
    ]);
  });

  it("lista de slugs vazia devolve NADA (nunca 'todos')", async () => {
    const u = randomUUID().slice(0, 8);
    await pkg(`plano-${u}`);
    expect(await listPublicSitePackages({ slugs: [] })).toEqual([]);
  });

  it("o DTO público não expõe campo administrativo nem de fornecedor", async () => {
    const u = randomUUID().slice(0, 8);
    await pkg(`plano-dto-${u}`);
    const [dto] = await listPublicSitePackages({ slugs: [`plano-dto-${u}`] });
    for (const key of [
      "tenantId",
      "space",
      "comboId",
      "provider",
      "externalAddonId",
      "createdById",
    ]) {
      expect(dto).not.toHaveProperty(key);
    }
    expect(dto).toMatchObject({ price: 99, pricePeriod: "MONTHLY" });
  });

  it("sem `slugs` o comportamento anterior é o mesmo (filtros de placement/categoria)", async () => {
    const u = randomUUID().slice(0, 8);
    await pkg(`home-${u}`, {
      placements: ["PACKAGES"],
      category: "PACOTES_DIGITAIS",
    });
    const got = await listPublicSitePackages({
      placement: "PACKAGES",
      category: "PACOTES_DIGITAIS",
    });
    expect(got.some((p) => p.slug === `home-${u}`)).toBe(true);
  });
});
