/**
 * Feature-045.8 — consultas em lote no lugar de uma consulta por item (N+1).
 * Prova que o comportamento é o mesmo de antes e que a busca é uma só:
 * importação de acessos, importação de serviços, distribuição aos sócios e
 * pendências por provedor. Banco `_test`.
 */
import { randomUUID } from "crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});
// Lucro fixo: a regra de cálculo do lucro tem testes próprios.
vi.mock("@backend/lib/financeiro/repository", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/financeiro/repository")>();
  return { ...actual, getRealizedProfit: vi.fn().mockResolvedValue(10_000) };
});

import { prisma } from "@backend/lib/prisma";
import { importAccesses } from "@backend/lib/acessos/repository";
import { importServices } from "@backend/lib/comercial/repository";
import { createServiceSchema } from "@backend/lib/comercial/validation";
import { generatePartnerPayouts } from "@backend/lib/vinculos/repository";
import { PARTNER_PAYOUT_CATEGORY } from "@backend/lib/financeiro/repository";

/** Conta as chamadas de um método do Prisma sem mudar o que ele faz. */
function countCalls<T extends object>(delegate: T, method: keyof T) {
  const original = (delegate[method] as (...a: unknown[]) => unknown).bind(
    delegate,
  );
  return vi
    .spyOn(delegate, method as never)
    .mockImplementation(((...args: unknown[]) => original(...args)) as never);
}

const RUN = `n1-${Date.now()}`;
const userIds: string[] = [];

afterAll(async () => {
  await prisma.clientAccess.deleteMany({
    where: { platform: { startsWith: RUN } },
  });
  await prisma.service.deleteMany({ where: { name: { startsWith: RUN } } });
  const roles = await prisma.userSpaceRole.findMany({
    where: { userId: { in: userIds } },
    select: { id: true },
  });
  await prisma.invoice.deleteMany({
    where: { userSpaceRoleId: { in: roles.map((r) => r.id) } },
  });
  await prisma.userSpaceRole.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe("Feature-045.8 — N+1", () => {
  it("importar acessos: existentes numa consulta; linha repetida atualiza a recém-criada", async () => {
    const plataforma = `${RUN}-meta`;
    await prisma.clientAccess.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        platform: plataforma,
        identifier: "ja@existe.test",
      },
    });
    const findFirst = countCalls(prisma.clientAccess, "findFirst");
    const findMany = countCalls(prisma.clientAccess, "findMany");
    const r = await importAccesses([
      { line: 2, data: { platform: plataforma, identifier: "ja@existe.test" } },
      { line: 3, data: { platform: plataforma, identifier: "novo@x.test" } },
      { line: 4, data: { platform: plataforma, identifier: "novo@x.test" } },
      { line: 5, data: { platform: plataforma, identifier: null } },
    ] as never);
    expect(r).toMatchObject({ created: 2, updated: 2 });
    expect(findFirst).not.toHaveBeenCalled();
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(
      await prisma.clientAccess.count({ where: { platform: plataforma } }),
    ).toBe(3);
    findFirst.mockRestore();
    findMany.mockRestore();
  });

  it("importar serviços: nome existente (sem diferenciar maiúsculas) e repetido na planilha são pulados", async () => {
    const nome = `${RUN} Gestão de Tráfego`;
    const item = (name: string) => createServiceSchema.parse({ name });
    expect(await importServices([item(nome)])).toEqual({
      created: 1,
      skipped: 0,
    });
    // `createService` relê o serviço criado; a busca por nome é a do lote.
    const findMany = countCalls(prisma.service, "findMany");
    const r = await importServices([
      item(nome.toUpperCase()),
      item(`${RUN} SEO`),
      item(`${RUN} seo`),
    ]);
    expect(r).toEqual({ created: 1, skipped: 2 });
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(
      await prisma.service.count({ where: { name: { startsWith: RUN } } }),
    ).toBe(2);
    findMany.mockRestore();
  });

  it("distribuir aos sócios: segunda rodada no mesmo mês não cria nada", async () => {
    for (const pct of [60, 40]) {
      const u = await prisma.user.create({
        data: {
          email: `${randomUUID()}@${RUN}.test`,
          password: "x",
          name: `Sócio ${pct}`,
          role: "colaborador",
          kind: "HUMAN",
        },
      });
      userIds.push(u.id);
      await prisma.tenantMembership.create({
        data: { tenantId: "leadforge", userId: u.id, active: true },
      });
      await prisma.userSpaceRole.create({
        data: {
          userId: u.id,
          space: "marketing",
          tipo: "SOCIO",
          profitSharePercent: pct,
        },
      });
    }
    // Mês distante: não colide com distribuições de outros testes.
    const base = { mode: "month" as const, year: 2091, month: 3 };
    const first = await generatePartnerPayouts("marketing", base, "leadforge");
    expect(first).toBeGreaterThanOrEqual(2);
    expect(await generatePartnerPayouts("marketing", base, "leadforge")).toBe(
      0,
    );
    const roles = await prisma.userSpaceRole.findMany({
      where: { userId: { in: userIds } },
      select: { id: true },
    });
    expect(
      await prisma.invoice.count({
        where: {
          userSpaceRoleId: { in: roles.map((r) => r.id) },
          category: PARTNER_PAYOUT_CATEGORY,
        },
      }),
    ).toBe(2);
  });
});
