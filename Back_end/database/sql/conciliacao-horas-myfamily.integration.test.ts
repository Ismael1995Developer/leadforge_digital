/**
 * O SQL de conciliação de horas contra um Postgres real de TESTE
 * (`_test`/`_ci`) — nunca contra dado de produção.
 *
 * Prova que toda consulta roda (tabela e coluna certas) e que as que fecham
 * a auditoria respondem o que dizem: virada de mês no fuso da empresa (F2),
 * destino de cada hora (F4/F6), sobreposição IA × humano (F5), o valor que a
 * API mostra do chamado (F3) e status sem coluna no Quadro (F8).
 *
 * O espaço e o chamado do arquivo são trocados por valores únicos deste teste:
 * as fixtures não se misturam com outros dados do banco de teste.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run Back_end/database/sql/conciliacao-horas-myfamily.integration
 */

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { TaskStatus } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { readSqlStatements } from "./statements";

const sfx = randomUUID().slice(0, 8);
const SPACE = `conc-${sfx}`;
const CODE = `CC-${sfx}`;

const consultas = readSqlStatements(
  join(process.cwd(), "Back_end/database/sql/conciliacao-horas-myfamily.sql"),
)
  .filter((s) => s.label !== null)
  .map((s) => ({
    ...s,
    sql: s.sql
      .replaceAll("'myfamily'::text AS espaco", `'${SPACE}'::text AS espaco`)
      .replaceAll("'MF-0008'::text AS chamado", `'${CODE}'::text AS chamado`),
  }));

type Linha = Record<string, unknown>;

async function rodar(label: string): Promise<Linha[]> {
  const q = consultas.find((c) => c.label === label);
  if (!q) throw new Error(`Consulta ${label} não existe no arquivo.`);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return tx.$queryRawUnsafe<Linha[]>(q.sql);
  });
}

/** `YYYY-MM-DD` do instante no fuso — a mesma pergunta que o SQL faz. */
function diaLocal(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

const SP = "America/Sao_Paulo";
let tzEmpresa = SP;
const ids = { ticket: "", comChamado: "", semVinculo: "", backlog: "" };

// 30/09 às 22h em Brasília = 01/10 01h UTC: a prévia mostra "01/10".
const E1 = new Date("2026-10-01T01:00:00Z");
// 01/10 às 00h30 em Brasília.
const E2 = new Date("2026-10-01T03:30:00Z");
const E3 = new Date("2026-09-15T13:00:00Z");
// IA na mesma tarefa, 30 min sobre a sessão humana E1 (01h–02h UTC).
const IA = new Date("2026-10-01T01:30:00Z");

const horas = (inicio: Date, segundos: number) => ({
  startedAt: inicio,
  endedAt: new Date(inicio.getTime() + segundos * 1000),
  seconds: segundos,
});

beforeAll(async () => {
  const empresa = await prisma.companyInfo.findUnique({
    where: { tenantId: "leadforge" },
    select: { timezone: true },
  });
  tzEmpresa = empresa?.timezone ?? SP;

  const ticket = await prisma.ticket.create({
    data: {
      space: SPACE,
      number: 1,
      code: CODE,
      type: "suporte",
      requesterName: "Fixture conciliação",
      requesterEmail: `${randomUUID()}@conciliacao.test`,
      billingKind: "BILLABLE",
      billable: true,
      estimatedMinutes: 60,
      hourlyRateCentsSnapshot: 10_000,
      estimatedAmountCents: 10_000,
    },
  });
  ids.ticket = ticket.id;

  const tarefa = (data: { ticketId?: string; status: TaskStatus }) =>
    prisma.task.create({
      data: { space: SPACE, title: `Fixture conciliação ${sfx}`, ...data },
    });
  ids.comChamado = (await tarefa({ ticketId: ticket.id, status: "TODO" })).id;
  ids.semVinculo = (await tarefa({ status: "IN_PROGRESS" })).id;
  ids.backlog = (await tarefa({ status: "BACKLOG" })).id;

  const classificada = (s: number) => ({
    regularSeconds: s,
    overtimeSeconds: 0,
  });
  await prisma.taskTimeEntry.createMany({
    data: [
      {
        space: SPACE,
        taskId: ids.comChamado,
        ...horas(E1, 3600),
        ...classificada(3600),
      },
      {
        space: SPACE,
        taskId: ids.comChamado,
        ...horas(E2, 1800),
        ...classificada(1800),
      },
      {
        space: SPACE,
        taskId: ids.semVinculo,
        ...horas(E3, 7200),
        ...classificada(7200),
      },
      {
        space: SPACE,
        taskId: ids.comChamado,
        executor: "AI",
        ...horas(IA, 3600),
      },
    ],
  });
});

afterAll(async () => {
  await prisma.task.deleteMany({ where: { space: SPACE } });
  await prisma.ticket.deleteMany({ where: { space: SPACE } });
});

describe("toda consulta roda, em transação de leitura", () => {
  it.each(consultas.map((c) => [c.label]))(
    "%s executa sem erro",
    async (label) => {
      const rows = await rodar(label as string);
      expect(Array.isArray(rows)).toBe(true);
    },
  );
});

describe("cada consulta responde o que diz responder", () => {
  it("Q02 — F2: a prévia mostra o dia UTC; o dia real é o do fuso da empresa", async () => {
    const rows = await rodar("Q02");
    const e1 = rows.find(
      (r) => (r.inicio_utc as Date).getTime() === E1.getTime(),
    )!;

    expect(e1.dia_na_previa).toBe("2026-10-01");
    expect(e1.dia_local).toBe(diaLocal(E1, tzEmpresa));
    expect(rows).toHaveLength(3);
  });

  it("Q04 — F2: conta as sessões que a prévia põe no mês errado", async () => {
    const rows = await rodar("Q04");
    const esperado = new Map<string, { total: number; mesErrado: number }>();
    for (const d of [E1, E2, E3]) {
      const local = diaLocal(d, tzEmpresa);
      const mes = local.slice(0, 7);
      const acc = esperado.get(mes) ?? { total: 0, mesErrado: 0 };
      acc.total += 1;
      if (d.toISOString().slice(0, 7) !== mes) acc.mesErrado += 1;
      esperado.set(mes, acc);
    }

    for (const [mes, acc] of esperado) {
      const r = rows.find((x) => x.mes_local === mes)!;
      expect(Number(r.sessoes_humanas), mes).toBe(acc.total);
      expect(Number(r.mes_errado_na_previa), mes).toBe(acc.mesErrado);
    }
  });

  it("Q05 — F4/F5/F6: chamado sem cliente, tarefa sem vínculo e IA aparecem com destino próprio", async () => {
    const rows = await rodar("Q05");
    const segundos = (destino: string) =>
      rows
        .filter((r) => r.mes !== "TOTAL" && r.destino === destino)
        .reduce((s, r) => s + Number(r.segundos), 0);

    expect(segundos("chamado: fora, chamado sem cliente")).toBe(5400);
    expect(segundos("sem vínculo: nenhum")).toBe(7200);
    expect(segundos("não humano: AI")).toBe(3600);

    const total = rows.find((r) => r.mes === "TOTAL")!;
    expect(Number(total.segundos)).toBe(5400 + 7200 + 3600);
  });

  it("Q06 — F4: a Jornada corta o mês no fuso da pessoa (padrão Brasília sem executor)", async () => {
    const rows = await rodar("Q06");
    const de = (mes: string) =>
      rows.find(
        (r) => r.mes === mes && r.usuario === "(sem executor gravado)",
      )!;

    expect(Number(de("2026-09").seg_jornada)).toBe(3600 + 7200);
    expect(Number(de("2026-10").seg_jornada)).toBe(1800);
  });

  it("Q07 — F5: mede a parte da IA sobreposta à sessão humana da mesma tarefa", async () => {
    const rows = await rodar("Q07");
    const ia = rows.find((r) => r.executor === "AI")!;

    expect(Number(ia.seg_total)).toBe(3600);
    expect(Number(ia.seg_em_tarefa_vinculada)).toBe(3600);
    expect(Number(ia.seg_sobreposto_humano_mesma_tarefa)).toBe(1800);
    expect(Number(ia.seg_vinculado_sem_sobreposicao)).toBe(1800);
  });

  it("Q08 — F3: o valor da API é o estimado, não o registrado", async () => {
    const [r] = await rodar("Q08");

    expect(r.chamado).toBe(CODE);
    expect(r.tem_cliente).toBe(false);
    expect(Number(r.api_valor_centavos)).toBe(10_000);
    expect(Number(r.seg_registrado)).toBe(5400);
    expect(Number(r.registrado_x_valor_hora_centavos)).toBe(15_000);
    expect(Number(r.valor_em_fechamento_centavos)).toBe(0);
  });

  it("Q10 — F8: tarefa em BACKLOG é ativa no Dashboard e some do Quadro", async () => {
    const [r] = await rodar("Q10");

    expect(Number(r.total)).toBe(3);
    expect(Number(r.dashboard_ativas)).toBe(3);
    expect(Number(r.quadro_ativas)).toBe(2);
    expect(Number(r.ativas_fora_do_quadro)).toBe(1);
  });
});
