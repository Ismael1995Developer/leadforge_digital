/**
 * Relatório NPS (Feature-054.2) no banco real: cálculo por categoria, filtro
 * pelo RETRATO do plano (resposta antiga fica "desconhecido"), CSAT fora do
 * NPS, comentário paginado e exportação sem identificar.
 */
import { afterAll, describe, expect, it } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

import { prisma } from "@backend/lib/prisma";
import {
  UNKNOWN_PACKAGE,
  exportTable,
  listComments,
  loadNpsReport,
  surveyPatchSchema,
  updateSurvey,
} from "./report";

const RUN = `rp${Date.now()}`;
const PRODUCT = `prod-${RUN}`;
const orgIds: string[] = [];
const T = (d: string) => new Date(`${d}T12:00:00Z`);
const q = {
  from: T("2026-01-01"),
  to: T("2026-12-31"),
  productKey: PRODUCT,
};

async function seed() {
  const o = await prisma.saasOrganization.create({
    data: { name: `Escritório ${RUN}` },
  });
  orgIds.push(o.id);
  let n = 0;
  const add = (
    score: number,
    date: string,
    extra: Record<string, unknown> = {},
  ) => {
    n += 1;
    return prisma.saasNpsResponse.create({
      data: {
        organizationId: o.id,
        userId: `lp:${RUN}${n}`,
        quarter: `${RUN}-${n}`,
        score,
        createdAt: T(date),
        productKey: PRODUCT,
        packageCode: "plus",
        ...extra,
      },
    });
  };
  // 2 promotores, 1 neutro, 2 detratores => NPS = (2-2)/5 = 0
  await add(10, "2026-03-10", { comment: "Excelente" });
  await add(9, "2026-03-20");
  await add(8, "2026-04-05");
  await add(3, "2026-04-15", { comment: "Lento", packageCode: "premium" });
  await add(6, "2026-05-02", { packageCode: null });
  // CSAT (1 a 5) não entra no NPS.
  await add(5, "2026-05-03", { kind: "CSAT" });
  return o.id;
}

afterAll(async () => {
  await prisma.saasNpsResponse.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
});

describe("relatório NPS (054.2)", () => {
  it("calcula pelo corte 9–10 / 7–8 / 0–6 e ignora CSAT", async () => {
    await seed();
    const r = await loadNpsReport(prisma, q);
    expect(r.total).toBe(5);
    expect(r.promoters).toBe(2);
    expect(r.passives).toBe(1);
    expect(r.detractors).toBe(2);
    expect(r.nps).toBe(0);
    expect(r.monthly.map((m) => m.month)).toEqual([
      "2026-03",
      "2026-04",
      "2026-05",
    ]);
    expect(r.monthly[0]).toMatchObject({ total: 2, nps: 100 });
  });

  it("sem respostas no filtro: sem dados (nunca zero inventado)", async () => {
    const r = await loadNpsReport(prisma, { ...q, productKey: "nenhum" });
    expect(r.total).toBe(0);
    expect(r.nps).toBeNull();
  });

  it("filtra pelo plano GRAVADO; sem plano gravado é desconhecido", async () => {
    const plus = await loadNpsReport(prisma, { ...q, packageCode: "plus" });
    expect(plus.total).toBe(3);
    const prem = await loadNpsReport(prisma, { ...q, packageCode: "premium" });
    expect(prem.total).toBe(1);
    const desc = await loadNpsReport(prisma, {
      ...q,
      packageCode: UNKNOWN_PACKAGE,
    });
    expect(desc.total).toBe(1);
    expect(desc.byPackage[0]?.packageCode).toBe(UNKNOWN_PACKAGE);
  });

  it("período: respostas fora da janela não contam", async () => {
    const r = await loadNpsReport(prisma, {
      ...q,
      from: T("2026-04-01"),
      to: T("2026-04-30"),
    });
    expect(r.total).toBe(2);
  });

  it("comentários paginados, mais novos primeiro, com a categoria", async () => {
    const c = await listComments(prisma, q, { skip: 0, take: 20 });
    expect(c.total).toBe(2);
    expect(c.items.map((i) => i.comment)).toEqual(["Lento", "Excelente"]);
    expect(c.items[0]).toMatchObject({ category: "detractor" });
    const p2 = await listComments(prisma, q, { skip: 1, take: 1 });
    expect(p2.items).toHaveLength(1);
  });

  it("exportação sai SEM organização nem pessoa, a menos que se peça", async () => {
    const anon = await exportTable(prisma, q, false);
    expect(anon[0]).toEqual([
      "Data",
      "Produto",
      "Plano",
      "Gatilho",
      "Nota",
      "Categoria",
      "Comentário",
    ]);
    expect(anon).toHaveLength(6); // cabeçalho + 5 NPS
    expect(JSON.stringify(anon)).not.toContain(RUN.slice(0, 2) + "Escritório");
    expect(JSON.stringify(anon)).not.toContain("Escritório");
    expect(JSON.stringify(anon)).not.toContain("lp:");
    const full = await exportTable(prisma, q, true);
    expect(full[0]).toContain("Organização");
    expect(JSON.stringify(full)).toContain("Escritório");
  });

  it("configuração: só pergunta, intervalo e ativo; campo extra é recusado", async () => {
    expect(
      surveyPatchSchema.safeParse({ question: "ok?", trigger: "X" }).success,
    ).toBe(false);
    expect(surveyPatchSchema.safeParse({ minDaysBetween: 0 }).success).toBe(
      false,
    );
    expect(
      await updateSurvey(prisma, "nao-existe", { active: false }),
    ).toBeNull();
  });
});
