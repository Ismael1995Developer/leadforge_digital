/**
 * Bloco B contra Postgres real (TEST_DATABASE_URL), tenant próprio por teste:
 * F1.1 dry-run (somente leitura), F2.1 unicidade da sessão entre tipos,
 * F2.2 sessão congelada e rascunho desatualizado.
 *
 * Taxas deliberadamente "estranhas" (R$ 47,50 projeto / R$ 123,45 chamado)
 * para provar que nada está fixo no código.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const tenantRef = vi.hoisted(() => ({ value: "" }));
vi.mock("@backend/lib/tenant/context", async (orig) => ({
  ...(await orig<typeof import("@backend/lib/tenant/context")>()),
  getCurrentTenantId: async () => tenantRef.value,
}));
const cookieStore: Record<string, string> = {};
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore[name] ? { name, value: cookieStore[name] } : undefined,
    set: (name: string, value: string) => {
      cookieStore[name] = value;
    },
  }),
}));

import { prisma } from "@backend/lib/prisma";
import {
  cancelBillingRun,
  createBillingRun,
  finalizeBillingRun,
  recalculateBillingRun,
} from "./repository";
import { buildDryRun } from "./dry-run";
import { updateTimeEntry } from "@backend/lib/tarefas/repository";
import type { HourlyBillingScope } from "./types";

const SPACE = "marketing";
const HOUR = 3600;
const PROJECT_RATE = 4750;
const TICKET_RATE = 12345;

let TENANT = "";
let scope: HourlyBillingScope;
const actor = { id: null, name: "Teste" };

interface Fx {
  client: string;
  plan: string;
  taskProject: string;
  taskTicket: string;
  ticket: string;
  user: string;
  agent: string;
  projectEntry: string;
  ticketEntry: string;
}
let fx: Fx;

const sept = () => ({
  clientId: fx.client,
  startDate: "2026-09-01",
  endDate: "2026-09-30",
});

async function entry(
  taskId: string,
  startedAtIso: string,
  seconds: number,
  extra: Partial<{
    executor: "HUMAN" | "AI" | "SYSTEM" | "MONITORING";
    origin: "TIMER" | "MANUAL" | null;
    createdById: string | null;
    performedById: string | null;
  }> = {},
) {
  const executor = extra.executor ?? "HUMAN";
  const startedAt = new Date(startedAtIso);
  return prisma.taskTimeEntry.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      taskId,
      executor,
      origin: extra.origin === undefined ? "TIMER" : extra.origin,
      seconds,
      regularSeconds: executor === "HUMAN" ? seconds : null,
      overtimeSeconds: executor === "HUMAN" ? 0 : null,
      startedAt,
      endedAt: new Date(startedAt.getTime() + seconds * 1000),
      performedById:
        extra.performedById === undefined ? fx.user : extra.performedById,
      createdById: extra.createdById ?? null,
    },
  });
}

beforeEach(async () => {
  TENANT = `b-${randomUUID().slice(0, 8)}`;
  tenantRef.value = TENANT;
  scope = { tenantId: TENANT, space: SPACE, canSeeCost: true };
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  cookieStore.lf_space = SPACE;
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
  const user = await prisma.user.create({
    data: {
      email: `u-${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Executora",
      role: "admin",
      spaces: [SPACE],
    },
  });
  const agent = await prisma.user.create({
    data: {
      email: `a-${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Agente",
      role: "colaborador",
      kind: "AI",
      spaces: [SPACE],
    },
  });
  const client = await prisma.client.create({
    data: { tenantId: TENANT, space: SPACE, companyName: "Cliente B" },
  });
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      name: "Projeto B",
      clientId: client.id,
      billingModel: "HOURLY",
      startDate: new Date("2026-08-01T12:00:00Z"),
      endDate: new Date("2026-12-01T12:00:00Z"),
    },
  });
  const number = 700000 + Math.floor(Math.random() * 90000);
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      number,
      code: `B-${number}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `s-${number}@exemplo.test`,
      clientId: client.id,
      billingKind: "BILLABLE",
      hourlyRateCentsSnapshot: TICKET_RATE,
      status: "CLOSED",
      closedAt: new Date("2026-09-20T15:00:00Z"),
      closureReason: "REQUESTER_ACCEPTED",
    },
  });
  const taskProject = await prisma.task.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: "Tarefa de projeto",
      projectPlanId: plan.id,
    },
  });
  const taskTicket = await prisma.task.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: "Tarefa do chamado",
      ticketId: ticket.id,
    },
  });
  await prisma.billableRate.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      scope: "SPACE",
      billableCentsPerHour: PROJECT_RATE,
      effectiveFrom: new Date("2026-01-01T00:00:00Z"),
    },
  });
  fx = {
    client: client.id,
    plan: plan.id,
    taskProject: taskProject.id,
    taskTicket: taskTicket.id,
    ticket: ticket.id,
    user: user.id,
    agent: agent.id,
    projectEntry: "",
    ticketEntry: "",
  };
  fx.projectEntry = (
    await entry(fx.taskProject, "2026-09-10T13:00:00Z", 2 * HOUR)
  ).id;
  fx.ticketEntry = (
    await entry(fx.taskTicket, "2026-09-11T13:00:00Z", 1 * HOUR)
  ).id;
});

afterEach(async () => {
  const where = { tenantId: TENANT };
  await prisma.billingLine.deleteMany({ where });
  await prisma.billingRun.deleteMany({ where });
  await prisma.taskTimeEntry.deleteMany({ where });
  await prisma.billableRate.deleteMany({ where });
  await prisma.task.deleteMany({ where });
  await prisma.ticket.deleteMany({ where });
  await prisma.projectPlan.deleteMany({ where });
  await prisma.client.deleteMany({ where });
  await prisma.userActivityEvent.deleteMany({ where });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
  await prisma.user.deleteMany({ where: { id: { in: [fx.user, fx.agent] } } });
});

const UTC = "UTC";
const dryRunInput = () => ({
  tenantId: TENANT,
  space: SPACE,
  from: "2026-09-01",
  to: "2026-10-31",
  periodStart: new Date("2026-09-01T00:00:00Z"),
  periodEnd: new Date("2026-11-01T00:00:00Z"),
  timezone: UTC,
});

describe("F1.1 — dry-run", () => {
  it("compara vigente × proposta com taxas configuráveis e competência pelo encerramento", async () => {
    await prisma.ticket.update({
      where: { id: fx.ticket },
      data: { closedAt: new Date("2026-10-05T15:00:00Z") },
    });
    const r = await buildDryRun(prisma, dryRunInput());

    // Vigente: projeto 2h × 47,50 = 95,00 e chamado 1h × 123,45, ambos em
    // setembro (data da sessão).
    expect(r.byCompetence["2026-09"].PROJECT_TIME.currentCents).toBe(9500);
    expect(r.byCompetence["2026-09"].TICKET_TIME.currentCents).toBe(12345);
    // Proposta: chamado fechado em 05/10 migra para outubro; projeto fica.
    expect(r.byCompetence["2026-09"].PROJECT_TIME.proposedCents).toBe(9500);
    expect(r.byCompetence["2026-10"].TICKET_TIME.proposedCents).toBe(12345);
    expect(r.totals.currentCents).toBe(21845);
    expect(r.totals.proposedCents).toBe(21845);
  });

  it("chamado não encerrado sai da proposta e fica visível; AI conta, SYSTEM não", async () => {
    await prisma.ticket.update({
      where: { id: fx.ticket },
      data: { status: "RESOLVED", closedAt: null, closureReason: null },
    });
    await entry(fx.taskProject, "2026-09-12T13:00:00Z", HOUR, {
      executor: "AI",
      createdById: fx.agent,
      performedById: null,
    });
    await entry(fx.taskProject, "2026-09-13T13:00:00Z", HOUR, {
      executor: "SYSTEM",
      performedById: null,
    });
    const r = await buildDryRun(prisma, dryRunInput());

    expect(r.totals.currentCents).toBe(21845); // vigente: só HUMAN
    // projeto 2h + 1h AI = 3h × 47,50; chamado fora
    expect(r.totals.proposedCents).toBe(14250);
    // SYSTEM nem é coletado; só o chamado não encerrado aparece.
    const reasons = r.exclusions.filter((e) => e.side === "proposed");
    expect(reasons.map((e) => e.reason)).toEqual(["TICKET_NOT_CLOSED"]);
  });

  it("AI sem origem confiável fica fora e é sinalizada; HUMAN gravado por agente aparece", async () => {
    const ai = await entry(fx.taskProject, "2026-09-12T13:00:00Z", HOUR, {
      executor: "AI",
      origin: null,
      performedById: null,
    });
    const human = await entry(fx.taskProject, "2026-09-14T13:00:00Z", HOUR, {
      createdById: fx.agent,
    });
    const r = await buildDryRun(prisma, dryRunInput());
    expect(r.anomalies.aiWithoutOrigin).toEqual([ai.id]);
    expect(r.anomalies.humanByAgent).toEqual([human.id]);
    expect(
      r.exclusions.some(
        (e) => e.side === "proposed" && e.reason === "AI_ORIGIN_UNTRUSTED",
      ),
    ).toBe(true);
  });

  it("detecta sobreposição HUMAN × AI e tarefa sem vínculo, sem excluir nada", async () => {
    const ai = await entry(fx.taskProject, "2026-09-10T13:30:00Z", HOUR, {
      executor: "AI",
      performedById: null,
    });
    const free = await prisma.task.create({
      data: { tenantId: TENANT, space: SPACE, title: "Sem vínculo" },
    });
    await entry(free.id, "2026-09-15T13:00:00Z", HOUR);
    const r = await buildDryRun(prisma, dryRunInput());
    expect(r.anomalies.overlaps).toEqual([
      {
        taskId: fx.taskProject,
        humanEntryId: fx.projectEntry,
        aiEntryId: ai.id,
      },
    ]);
    expect(r.anomalies.unlinked).toEqual({ count: 1, seconds: HOUR });
    // a sobreposição não exclui: as 3h entram (3 × 47,50)
    expect(r.byCompetence["2026-09"].PROJECT_TIME.proposedCents).toBe(14250);
  });

  it("é somente leitura: o Postgres recusa escrita e nada muda", async () => {
    const count = async () => [
      await prisma.billingRun.count({ where: { tenantId: TENANT } }),
      await prisma.billingLine.count({ where: { tenantId: TENANT } }),
      await prisma.taskTimeEntry.count({ where: { tenantId: TENANT } }),
    ];
    const before = await count();
    let writeRefused = false;
    await prisma
      .$transaction(async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        await buildDryRun(tx, dryRunInput());
        try {
          await tx.taskTimeEntry.deleteMany({ where: { tenantId: TENANT } });
        } catch {
          writeRefused = true;
          throw new Error("rollback");
        }
      })
      .catch(() => undefined);
    expect(writeRefused).toBe(true);
    expect(await count()).toEqual(before);
  });

  it("isolamento: outro tenant não aparece", async () => {
    const r = await buildDryRun(prisma, {
      ...dryRunInput(),
      tenantId: `outro-${randomUUID().slice(0, 6)}`,
    });
    expect(r.rows).toEqual([]);
    expect(r.totals.currentCents).toBe(0);
  });
});

describe("F2.1 — uma sessão, um fechamento ativo", () => {
  it("o mesmo período não gera um segundo fechamento com as mesmas sessões", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    expect(run?.lineCount).toBe(2);
    await expect(createBillingRun(scope, sept(), actor)).rejects.toThrow(
      /Nada a fechar/,
    );
  });

  it("o índice impede a mesma sessão com o outro tipo (chamado como projeto)", async () => {
    await createBillingRun(scope, sept(), actor);
    const other = await prisma.billingRun.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: fx.client,
        periodStartDate: "2026-10-01",
        periodEndDate: "2026-10-31",
        timezone: UTC,
        periodStart: new Date("2026-10-01T00:00:00Z"),
        periodEnd: new Date("2026-11-01T00:00:00Z"),
      },
    });
    await expect(
      prisma.billingLine.create({
        data: {
          billingRunId: other.id,
          tenantId: TENANT,
          space: SPACE,
          clientId: fx.client,
          sourceType: "PROJECT_TIME",
          sourceId: fx.ticketEntry,
          description: "duplicada",
          rateSource: "NONE",
          amountCents: 1,
          billable: true,
          sourceOccurredAt: new Date("2026-09-11T13:00:00Z"),
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("outro tenant com o mesmo id de sessão não é afetado pelo índice", async () => {
    // O índice é por (tenantId, sourceId): ids são cuid globais, mas o
    // escopo do tenant precisa estar na chave.
    const idx = await prisma.$queryRaw<Array<{ indexdef: string }>>`
      SELECT indexdef FROM pg_indexes
      WHERE indexname = 'BillingLine_active_time_source_key'`;
    expect(idx[0].indexdef).toContain('"tenantId"');
    expect(idx[0].indexdef).toContain('"sourceId"');
    expect(idx[0].indexdef).toContain('"releasedAt" IS NULL');
  });

  it("depois de cancelar, a sessão volta a poder ser faturada (releasedAt)", async () => {
    const run = (await createBillingRun(scope, sept(), actor))!;
    await cancelBillingRun(scope, run.id, actor, null);
    const again = await createBillingRun(scope, sept(), actor);
    expect(again?.lineCount).toBe(2);
  });

  it("criações concorrentes: só uma vence e há 2 linhas ativas", async () => {
    const results = await Promise.allSettled([
      createBillingRun(scope, sept(), actor),
      createBillingRun(scope, sept(), actor),
      createBillingRun(scope, sept(), actor),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const active = await prisma.billingLine.count({
      where: { tenantId: TENANT, releasedAt: null },
    });
    expect(active).toBe(2);
    // Um único fechamento, e as duas linhas são sessões DIFERENTES (o
    // fixture tem 2 sessões) — não há duplicidade financeira.
    const lines = await prisma.billingLine.findMany({
      where: { tenantId: TENANT, releasedAt: null },
      select: { billingRunId: true, sourceId: true },
    });
    expect(new Set(lines.map((l) => l.billingRunId)).size).toBe(1);
    expect(new Set(lines.map((l) => l.sourceId))).toEqual(
      new Set([fx.projectEntry, fx.ticketEntry]),
    );
    expect(await prisma.billingRun.count({ where: { tenantId: TENANT } })).toBe(
      1,
    );
  });
});

describe("F2.2 — sessão congelada e rascunho desatualizado", () => {
  const edit = (entryId: string, startedAt: string, endedAt: string) =>
    updateTimeEntry(
      entryId,
      { startedAt, endedAt, reason: "Correção de ponto" },
      { userId: fx.user, isAdmin: true },
    );

  it("DRAFT: a sessão pode ser corrigida, mas finalizar exige recalcular", async () => {
    const run = (await createBillingRun(scope, sept(), actor))!;
    // Correção de ponto com jornada classificada (o que updateTimeEntry
    // grava em sessão com scheduleSnapshot): 2h passam a 1h normal.
    await prisma.taskTimeEntry.update({
      where: { id: fx.projectEntry },
      data: { seconds: HOUR, regularSeconds: HOUR },
    });
    await expect(finalizeBillingRun(scope, run.id, actor)).rejects.toThrow(
      /desatualizado/i,
    );
    const re = await recalculateBillingRun(scope, run.id, actor);
    expect(re.projectAmountCents).toBe(4750); // 1h × 47,50
    const done = await finalizeBillingRun(scope, run.id, actor);
    expect(done.status).toBe("FINALIZED");
  });

  it("correção real (updateTimeEntry, com scheduleSnapshot) deixa o DRAFT desatualizado; recalcular e finalizar funciona", async () => {
    await prisma.taskTimeEntry.update({
      where: { id: fx.projectEntry },
      data: {
        scheduleSnapshot: {
          workDays: [0, 1, 2, 3, 4, 5, 6],
          workStart: "08:00",
          workEnd: "18:00",
          breaks: [],
          timezone: "UTC",
        },
      },
    });
    const run = (await createBillingRun(scope, sept(), actor))!;
    expect(run.projectAmountCents).toBe(9500);

    await edit(
      fx.projectEntry,
      "2026-09-10T13:00:00.000Z",
      "2026-09-10T14:00:00.000Z",
    );
    const row = await prisma.taskTimeEntry.findUniqueOrThrow({
      where: { id: fx.projectEntry },
    });
    expect(row.seconds).toBe(HOUR);
    expect(row.regularSeconds).toBe(HOUR); // reclassificada pelo snapshot

    await expect(finalizeBillingRun(scope, run.id, actor)).rejects.toThrow(
      /desatualizado/i,
    );
    const re = await recalculateBillingRun(scope, run.id, actor);
    expect(re.projectAmountCents).toBe(4750);
    expect((await finalizeBillingRun(scope, run.id, actor)).status).toBe(
      "FINALIZED",
    );
  });

  it("FINALIZED: a sessão não pode mais ser alterada", async () => {
    const run = (await createBillingRun(scope, sept(), actor))!;
    await finalizeBillingRun(scope, run.id, actor);
    await expect(
      edit(
        fx.projectEntry,
        "2026-09-10T13:00:00.000Z",
        "2026-09-10T14:00:00.000Z",
      ),
    ).rejects.toThrow(/fechamento/i);
    const row = await prisma.taskTimeEntry.findUniqueOrThrow({
      where: { id: fx.projectEntry },
    });
    expect(row.seconds).toBe(2 * HOUR);
  });

  it("depois do cancelamento a sessão volta a ser editável", async () => {
    const run = (await createBillingRun(scope, sept(), actor))!;
    await finalizeBillingRun(scope, run.id, actor);
    await cancelBillingRun(scope, run.id, actor, "Erro de apontamento");
    await edit(
      fx.projectEntry,
      "2026-09-10T13:00:00.000Z",
      "2026-09-10T14:00:00.000Z",
    );
    const row = await prisma.taskTimeEntry.findUniqueOrThrow({
      where: { id: fx.projectEntry },
    });
    expect(row.seconds).toBe(HOUR);
  });

  it("chamado reclassificado ou taxa trocada deixam o rascunho desatualizado", async () => {
    const run = (await createBillingRun(scope, sept(), actor))!;
    await prisma.ticket.update({
      where: { id: fx.ticket },
      data: { billingKind: "NON_BILLABLE_OTHER" },
    });
    await expect(finalizeBillingRun(scope, run.id, actor)).rejects.toThrow(
      /desatualizado/i,
    );

    await recalculateBillingRun(scope, run.id, actor);
    await prisma.billableRate.updateMany({
      where: { tenantId: TENANT },
      data: { billableCentsPerHour: 12345 },
    });
    await expect(finalizeBillingRun(scope, run.id, actor)).rejects.toThrow(
      /desatualizado/i,
    );
  });

  it("rascunho sem mudanças finaliza e repetir é idempotente", async () => {
    const run = (await createBillingRun(scope, sept(), actor))!;
    const a = await finalizeBillingRun(scope, run.id, actor);
    const b = await finalizeBillingRun(scope, run.id, actor);
    expect(a.status).toBe("FINALIZED");
    expect(b.status).toBe("FINALIZED");
  });
});
