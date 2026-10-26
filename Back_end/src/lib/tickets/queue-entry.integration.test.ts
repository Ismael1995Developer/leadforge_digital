/**
 * Entrada na fila dentro das transações reais — 2C, etapa 4
 * (`docs/tickets-2c-fila-sla.md`). Contra Postgres de verdade, pelos
 * caminhos de verdade: `triageTicket`, `applyClientDecision` e
 * `decideTicketProjectLink`.
 *
 * O que só aparece com banco real, e é a razão desta suíte existir:
 *
 * - **idempotência sob concorrência** — `UPDATE … WHERE queueEnteredAt IS
 *   NULL` sob o advisory lock que já existe. Cinco decisões simultâneas, o
 *   replay do link e a corrida triagem × vínculo (teste 11 da auditoria, B8)
 *   só se provam com transações concorrentes de verdade;
 * - **as regras financeiras intocadas** — a etapa 4 grava quatro campos
 *   novos e NENHUM campo de dinheiro. O teste compara o antes e o depois;
 * - **o prazo congelado** — mudar o calendário depois não pode reagendar o
 *   que já foi prometido.
 *
 * O prazo esperado é conferido com `addBusinessDays`, a mesma função pura
 * que o código usa — aqui o que se prova é a LIGAÇÃO (entrada certa, janela
 * certa, meta certa, gravação certa), não o algoritmo do calendário, que
 * tem prova própria com datas literais em `business-calendar.test.ts`
 * (etapa 1). Além da igualdade, cada caso confere fatos independentes: o
 * prazo cai dentro do expediente e é posterior à entrada.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/queue-entry.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
// Nenhuma destas transações envia e-mail (quem envia é a rota, depois do
// commit) — o mock existe para PROVAR isso, e no módulo certo: `sendEmail`
// devolve `{ success: false }` em vez de lançar, então mockar só o índice
// deixaria uma chamada real passar despercebida.
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { sendEmail } from "@backend/lib/email/sender";
import { setBillableRate } from "@backend/lib/jornada/finance/repository";
import {
  createProjectPlan,
  completeProjectPlanStage,
} from "@backend/lib/planejamentos/repository";
import {
  addBusinessDays,
  isBusinessMoment,
  type BusinessWindow,
} from "./business-calendar";
import { startOfDayInZone } from "./approval-decision";
import {
  applyClientDecision,
  triageTicket,
  type TriageTicketResult,
} from "./repository";
import { decideTicketProjectLink } from "./project-link-repository";
import { createApprovalToken } from "./approval";
import { resolveEffectiveQueueEntry, resolveQueueClockState } from "./queue";
import { isExecutionAllowed } from "./triage";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";
const RATE_CENTS = 15_000; // R$ 150,00/h → 60 min = R$ 150,00
const LIMITE_CENTS = 200_000; // R$ 2.000,00
const ACTOR_ID = "queue-entry-integration-user";

/** A janela que o teste configura na empresa — a mesma que o código lerá. */
const JANELA: BusinessWindow = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: "America/Sao_Paulo",
};

vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));
vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);

const ticketIds: string[] = [];
const taskIds: string[] = [];
const planIds: string[] = [];
let seq = 70_000;

const TRIAGEM_BASE = {
  priority: "HIGH" as const,
  technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
};

/** Chamado recém-aberto (PENDING_TRIAGE) + sua Task, como a abertura produz. */
async function novoChamado(
  opts: { referenciaProjeto?: boolean; status?: string } = {},
) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Task de chamado ${randomUUID()}`,
      status: "TODO",
    },
    select: { id: true },
  });
  taskIds.push(task.id);
  seq += 1;
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      number: seq,
      code: `QF-${seq}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      taskId: task.id,
      ...(opts.status ? { status: opts.status as "OPEN" } : {}),
      ...(opts.referenciaProjeto
        ? ({
            projectReference: "Projeto do cliente",
            projectLinkState: "REQUESTED",
            projectLinkRequestedAt: new Date(),
          } as const)
        : {}),
    },
  });
  ticketIds.push(ticket.id);
  await prisma.task.update({
    where: { id: task.id },
    data: { ticketId: ticket.id },
  });
  return ticket;
}

async function lerChamado(id: string) {
  return prisma.ticket.findUniqueOrThrow({ where: { id } });
}

/** Só os campos que a etapa 4 NÃO pode encostar. */
async function financeiroDe(id: string) {
  return prisma.ticket.findUniqueOrThrow({
    where: { id },
    select: {
      triageState: true,
      billingKind: true,
      billable: true,
      requiresClientApproval: true,
      estimatedAmountCents: true,
      hourlyRateCentsSnapshot: true,
      exposureAtTriageCents: true,
      exposureLimitCentsSnapshot: true,
      approvalModeAtTriage: true,
      complementaryHoursRequired: true,
    },
  });
}

async function projetoEmBeta(betaReserveMinutes = 600) {
  const plan = await createProjectPlan(
    {
      name: `Projeto ${randomUUID()}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
      betaReserveMinutes,
    },
    "MANUAL",
  );
  planIds.push(plan.id);
  for (const code of ["BACKLOG", "PLANNING", "DEVELOPMENT", "QA"] as const) {
    await completeProjectPlanStage(plan.id, code);
  }
  return plan;
}

/** Triagem pelo caminho real, devolvendo também o chamado já relido. */
async function triar(
  ticketId: string,
  input: {
    billable: boolean;
    estimatedMinutes: number;
    priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  },
): Promise<TriageTicketResult> {
  return triageTicket(
    ticketId,
    {
      ...TRIAGEM_BASE,
      priority: input.priority ?? "HIGH",
      estimatedMinutes: input.estimatedMinutes,
      billable: input.billable,
      ...(input.billable ? {} : { billingReason: "Cortesia" }),
    },
    ACTOR_ID,
  );
}

/** O prazo que a etapa 1 calcularia para esta entrada e esta classe. */
function prazoEsperado(entrada: Date, dias: number): Date {
  return addBusinessDays(entrada, dias, JANELA, []);
}

/** Conferências independentes da igualdade: dentro do expediente e depois
 *  da entrada. Um prazo "certo" fora da janela seria um erro de ligação. */
function conferirPrazoCoerente(entrada: Date, prazo: Date) {
  expect(isBusinessMoment(prazo, JANELA)).toBe(true);
  expect(prazo.getTime()).toBeGreaterThan(entrada.getTime());
}

beforeEach(async () => {
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(sendEmail).mockClear();

  await prisma.user.upsert({
    where: { id: ACTOR_ID },
    update: {},
    create: {
      id: ACTOR_ID,
      email: `queue-entry-${randomUUID()}@example.test`,
      password: "hash-de-teste-nao-real",
      name: "Responsável de teste",
      role: "admin",
      spaces: [SPACE],
    },
  });

  // Horário de funcionamento da EMPRESA (etapa 3) — a fonte do calendário da
  // fila. Só os campos de horário: telefone/e-mail/razão social ficam como
  // estiverem.
  await prisma.companyInfo.upsert({
    where: { tenantId: TENANT_ID },
    create: { tenantId: TENANT_ID, ...JANELA },
    update: { ...JANELA },
  });
  await prisma.companyCalendarException.deleteMany({
    where: { tenantId: TENANT_ID },
  });
  // Metas D1: urgente D+1, padrão D+3.
  await prisma.ticketQueueSettings.upsert({
    where: { tenantId: TENANT_ID },
    create: {
      tenantId: TENANT_ID,
      slaUrgentBusinessDays: 1,
      slaStandardBusinessDays: 3,
      queueParallelism: 1,
    },
    update: { slaUrgentBusinessDays: 1, slaStandardBusinessDays: 3 },
  });

  await prisma.pricingSettings.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    create: {
      tenantId: TENANT_ID,
      space: SPACE,
      ticketOpenExposureLimitCents: LIMITE_CENTS,
      warrantyDefaultDays: 30,
    },
    update: {
      ticketOpenExposureLimitCents: LIMITE_CENTS,
      warrantyDefaultDays: 30,
    },
  });
  await prisma.billableRate.deleteMany({
    where: { tenantId: TENANT_ID, space: SPACE, scope: "SPACE" },
  });
  await setBillableRate({
    scope: "SPACE",
    billableCentsPerHour: RATE_CENTS,
    effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
    space: SPACE,
  });
  await prisma.ticketApproverConfig.deleteMany({
    where: { tenantId: TENANT_ID, space: SPACE },
  });
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  const p = planIds.splice(0);
  if (t.length) {
    await prisma.ticketApprovalToken.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  }
  if (k.length) await prisma.task.deleteMany({ where: { id: { in: k } } });
  if (p.length) {
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: p } } });
  }
  await prisma.companyCalendarException.deleteMany({
    where: { tenantId: TENANT_ID },
  });
  await prisma.billableRate.deleteMany({
    where: { tenantId: TENANT_ID, space: SPACE, scope: "SPACE" },
  });
  await prisma.ticketApproverConfig.deleteMany({
    where: { tenantId: TENANT_ID, space: SPACE },
  });
});

// ---------------------------------------------------------------------------
// Tabela 3.1 — pela TRIAGEM
// ---------------------------------------------------------------------------

describe("entrada na fila pela triagem", () => {
  it("cortesia entra na própria triagem: queueEnteredAt = triagedAt, classe padrão, prazo D+3", async () => {
    const ticket = await novoChamado();

    const result = await triar(ticket.id, {
      billable: false,
      estimatedMinutes: 60,
    });

    expect(result.queueEntry.entered).toBe(true);
    const row = await lerChamado(ticket.id);
    expect(row.triageState).toBe("READY");
    // D2 ao pé da letra: sem aprovação nem adiamento pendente, "fim da
    // triagem" e "início do SLA" são o MESMO instante.
    expect(row.queueEnteredAt?.getTime()).toBe(row.triagedAt?.getTime());
    expect(row.slaClass).toBe("STANDARD");
    expect(row.slaStartDueAt?.getTime()).toBe(
      prazoEsperado(row.triagedAt as Date, 3).getTime(),
    );
    conferirPrazoCoerente(row.triagedAt as Date, row.slaStartDueAt as Date);
    expect(row.slaStartTargetMinutes).toBeGreaterThan(0);
  });

  it("faturável ABAIXO do limite entra (READY)", async () => {
    const ticket = await novoChamado();

    await triar(ticket.id, { billable: true, estimatedMinutes: 60 }); // R$ 150

    const row = await lerChamado(ticket.id);
    expect(row.triageState).toBe("READY");
    expect(row.queueEnteredAt).not.toBeNull();
  });

  it("faturável ACIMA do limite NÃO entra: aguarda a autorização financeira", async () => {
    const ticket = await novoChamado();

    const result = await triar(ticket.id, {
      billable: true,
      estimatedMinutes: 900, // R$ 2.250 > R$ 2.000
    });

    expect(result.queueEntry.entered).toBe(false);
    const row = await lerChamado(ticket.id);
    expect(row.triageState).toBe("AWAITING_CLIENT_APPROVAL");
    expect(row.queueEnteredAt).toBeNull();
    expect(row.slaClass).toBeNull();
    expect(row.slaStartDueAt).toBeNull();
  });

  it("modalidade REQUIRED: mesmo dentro do limite, só entra depois de APPROVED", async () => {
    await prisma.ticketApproverConfig.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        primaryEmail: "aprovador@cliente.test",
        requireExternalApproval: true,
      },
    });
    const ticket = await novoChamado();

    const result = await triar(ticket.id, {
      billable: true,
      estimatedMinutes: 60, // dentro do limite — quem exige é a modalidade
    });

    expect(result.approvalToken).toBeTruthy();
    expect((await lerChamado(ticket.id)).queueEnteredAt).toBeNull();

    const decisao = await applyClientDecision({
      token: result.approvalToken as string,
      decision: "APPROVED",
      reason: null,
      deferredUntil: null,
    });

    expect(decisao.outcome).toBe("APPLIED");
    const row = await lerChamado(ticket.id);
    expect(row.triageState).toBe("APPROVED");
    expect(row.status).toBe("IN_QUEUE");
    expect(row.queueEnteredAt?.getTime()).toBe(row.clientDecisionAt?.getTime());
  });

  it("prioridade URGENT na triagem: classe URGENT e prazo D+1", async () => {
    const ticket = await novoChamado();

    await triar(ticket.id, {
      billable: false,
      estimatedMinutes: 60,
      priority: "URGENT",
    });

    const row = await lerChamado(ticket.id);
    expect(row.slaClass).toBe("URGENT");
    expect(row.slaStartDueAt?.getTime()).toBe(
      prazoEsperado(row.triagedAt as Date, 1).getTime(),
    );
    // D+1 é estritamente mais cedo que o D+3 do padrão — a classe muda o
    // prazo de verdade, não só o rótulo.
    expect(row.slaStartDueAt!.getTime()).toBeLessThan(
      prazoEsperado(row.triagedAt as Date, 3).getTime(),
    );
  });

  it("chamado CANCELADO não entra na fila, mesmo triado", async () => {
    const ticket = await novoChamado({ status: "CANCELLED" });

    const result = await triar(ticket.id, {
      billable: false,
      estimatedMinutes: 60,
    });

    expect(result.queueEntry.entered).toBe(false);
    expect((await lerChamado(ticket.id)).queueEnteredAt).toBeNull();
  });

  it("nenhuma destas transações envia e-mail", async () => {
    const ticket = await novoChamado();
    await triar(ticket.id, { billable: false, estimatedMinutes: 60 });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Tabela 3.1 — pela DECISÃO do aprovador
// ---------------------------------------------------------------------------

describe("entrada na fila pela decisão do aprovador", () => {
  /** Chamado triado ACIMA do limite: fica esperando a autorização. */
  async function chamadoAguardando() {
    const ticket = await novoChamado();
    const result = await triar(ticket.id, {
      billable: true,
      estimatedMinutes: 900,
    });
    expect(result.approvalToken).toBeTruthy();
    return { ticket, token: result.approvalToken as string };
  }

  it("APROVADO entra com queueEnteredAt = clientDecisionAt e prazo a partir dali", async () => {
    const { ticket, token } = await chamadoAguardando();

    await applyClientDecision({
      token,
      decision: "APPROVED",
      reason: null,
      deferredUntil: null,
    });

    const row = await lerChamado(ticket.id);
    expect(row.queueEnteredAt?.getTime()).toBe(row.clientDecisionAt?.getTime());
    // O tempo de espera pela aprovação NÃO conta: a entrada é a decisão,
    // nunca a triagem (D2).
    expect(row.queueEnteredAt!.getTime()).toBeGreaterThanOrEqual(
      row.triagedAt!.getTime(),
    );
    expect(row.slaStartDueAt?.getTime()).toBe(
      prazoEsperado(row.clientDecisionAt as Date, 3).getTime(),
    );
  });

  it("RECUSADO com cobrança não entra", async () => {
    const { ticket, token } = await chamadoAguardando();

    await applyClientDecision({
      token,
      decision: "REJECTED",
      reason: "Valor acima do orçamento deste mês.",
      deferredUntil: null,
    });

    const row = await lerChamado(ticket.id);
    expect(row.triageState).toBe("REJECTED");
    expect(row.queueEnteredAt).toBeNull();
  });

  it("ADIADO grava a entrada FUTURA (a data escolhida) e o prazo a partir dela", async () => {
    const { ticket, token } = await chamadoAguardando();
    // 30 dias à frente, no fuso da empresa — bem dentro do teto de adiamento.
    const alvo = new Date(Date.now() + 30 * 24 * 3_600_000);
    const ymd = alvo.toISOString().slice(0, 10);

    await applyClientDecision({
      token,
      decision: "DEFERRED",
      reason: "Retomar depois do fechamento do mês.",
      deferredUntil: ymd,
    });

    const row = await lerChamado(ticket.id);
    const meiaNoite = startOfDayInZone(ymd, JANELA.timezone);
    expect(row.deferredUntil?.getTime()).toBe(meiaNoite.getTime());
    // A entrada é a DATA, não o instante da decisão — e está no futuro.
    expect(row.queueEnteredAt?.getTime()).toBe(meiaNoite.getTime());
    expect(row.queueEnteredAt!.getTime()).toBeGreaterThan(Date.now());
    expect(row.slaStartDueAt?.getTime()).toBe(
      prazoEsperado(meiaNoite, 3).getTime(),
    );
    conferirPrazoCoerente(meiaNoite, row.slaStartDueAt as Date);
  });

  it("replay do link (ALREADY_USED) não muda entrada nem prazo", async () => {
    const { ticket, token } = await chamadoAguardando();
    await applyClientDecision({
      token,
      decision: "APPROVED",
      reason: null,
      deferredUntil: null,
    });
    const antes = await lerChamado(ticket.id);

    const replay = await applyClientDecision({
      token,
      decision: "APPROVED",
      reason: null,
      deferredUntil: null,
    });

    expect(replay.outcome).toBe("ALREADY_USED");
    const depois = await lerChamado(ticket.id);
    expect(depois.queueEnteredAt?.getTime()).toBe(
      antes.queueEnteredAt?.getTime(),
    );
    expect(depois.slaStartDueAt?.getTime()).toBe(
      antes.slaStartDueAt?.getTime(),
    );
  });

  it("cinco decisões simultâneas: no máximo UMA entrada na fila", async () => {
    const { ticket } = await chamadoAguardando();
    // Cinco links VÁLIDOS do mesmo chamado, decididos ao mesmo tempo — pior
    // caso deliberado: cada transação tem o próprio token para consumir, e a
    // checagem de estado de cada uma lê o chamado ANTES de as outras
    // commitarem. Quantas decisões a 2B aceita nesse cenário é assunto dela
    // (o fluxo real emite um link por vez, e o escalonamento supera o
    // anterior); o que a etapa 4 precisa garantir é que a FILA não duplica.
    const tokens = await Promise.all(
      Array.from({ length: 5 }, () =>
        createApprovalToken(prisma, { ticketId: ticket.id }),
      ),
    );

    const resultados = await Promise.all(
      tokens.map((token) =>
        applyClientDecision({
          token,
          decision: "APPROVED",
          reason: null,
          deferredUntil: null,
        }).catch((e: Error) => ({
          outcome: "ERROR" as const,
          erro: e.message,
        })),
      ),
    );

    // Só uma transação atravessou o `WHERE queueEnteredAt IS NULL`.
    const entradas = resultados.filter(
      (r) => r.outcome === "APPLIED" && r.queueEntry.entered,
    );
    expect(entradas).toHaveLength(1);
    const vencedora = entradas[0] as Extract<
      (typeof resultados)[number],
      { outcome: "APPLIED" }
    >;

    const row = await lerChamado(ticket.id);
    expect(row.triageState).toBe("APPROVED");
    // O que ficou gravado é exatamente o da transação que venceu a corrida —
    // nenhuma das outras sobrescreveu o instante nem o prazo.
    expect(row.queueEnteredAt?.getTime()).toBe(
      vencedora.queueEntry.enteredAt?.getTime(),
    );
    expect(row.slaStartDueAt?.getTime()).toBe(
      vencedora.queueEntry.slaStartDueAt?.getTime(),
    );
  });

  it("a entrada na fila não encosta em nenhum campo financeiro", async () => {
    const { ticket, token } = await chamadoAguardando();
    const antes = await financeiroDe(ticket.id);

    await applyClientDecision({
      token,
      decision: "APPROVED",
      reason: null,
      deferredUntil: null,
    });

    const depois = await financeiroDe(ticket.id);
    // `triageState` é o único que a DECISÃO muda — por ela mesma, não pela
    // fila. Todo o resto (valor, taxa, exposição, limite, modalidade) fica
    // idêntico.
    expect({ ...depois, triageState: antes.triageState }).toEqual(antes);
    expect(depois.triageState).toBe("APPROVED");
  });
});

// ---------------------------------------------------------------------------
// Tabela 3.1 — pelo VÍNCULO com projeto
// ---------------------------------------------------------------------------

describe("entrada na fila pelo vínculo com projeto", () => {
  it("vínculo aprovado DEPOIS da triagem libera e entra com projectLinkDecisionAt", async () => {
    const plan = await projetoEmBeta();
    const ticket = await novoChamado();
    // Triado acima do limite: parado esperando o aval financeiro.
    await triar(ticket.id, { billable: true, estimatedMinutes: 900 });
    expect((await lerChamado(ticket.id)).queueEnteredAt).toBeNull();

    const result = await decideTicketProjectLink(
      {
        ticketId: ticket.id,
        decision: "APPROVE",
        projectPlanId: plan.id,
        workKind: "BUG",
        reason: null,
      },
      ACTOR_ID,
    );

    expect(result.queueEntry.entered).toBe(true);
    const row = await lerChamado(ticket.id);
    // A cobrança deixou de existir: vira READY e entra na decisão do vínculo.
    expect(row.billingKind).toBe("NON_BILLABLE_PROJECT");
    expect(row.queueEnteredAt?.getTime()).toBe(
      row.projectLinkDecisionAt?.getTime(),
    );
    expect(row.slaStartDueAt?.getTime()).toBe(
      prazoEsperado(row.projectLinkDecisionAt as Date, 3).getTime(),
    );
  });

  it("vínculo REJEITADO não cria entrada nem prazo", async () => {
    const ticket = await novoChamado({ referenciaProjeto: true });

    const result = await decideTicketProjectLink(
      { ticketId: ticket.id, decision: "REJECT", reason: "Não é do projeto." },
      ACTOR_ID,
    );

    expect(result.queueEntry.entered).toBe(false);
    const row = await lerChamado(ticket.id);
    expect(row.projectLinkState).toBe("REJECTED");
    // Continua PENDING_TRIAGE: rejeitar o vínculo não tria nada.
    expect(row.triageState).toBe("PENDING_TRIAGE");
    expect(row.queueEnteredAt).toBeNull();
  });

  it("B8 — triagem e vínculo CONCORRENTES: um desfecho coerente e UMA entrada", async () => {
    const plan = await projetoEmBeta();
    const ticket = await novoChamado({ referenciaProjeto: true });

    // As duas disputam o MESMO advisory lock de exposição. Qualquer que seja
    // a ordem, o desfecho tem que ser coerente — nunca um token de aprovação
    // para um chamado que virou gratuito, nunca duas entradas.
    const [triagem, vinculo] = await Promise.allSettled([
      triar(ticket.id, { billable: true, estimatedMinutes: 900 }),
      decideTicketProjectLink(
        {
          ticketId: ticket.id,
          decision: "APPROVE",
          projectPlanId: plan.id,
          workKind: "BUG",
          reason: null,
        },
        ACTOR_ID,
      ),
    ]);

    const row = await lerChamado(ticket.id);
    expect(row.projectLinkState).toBe("APPROVED");

    const tokensVivos = await prisma.ticketApprovalToken.count({
      where: { ticketId: ticket.id, usedAt: null, supersededAt: null },
    });

    if (triagem.status === "rejected") {
      // O vínculo chegou primeiro e a triagem foi recusada (vínculo pendente
      // trava a triagem): o chamado segue PENDING_TRIAGE e não entra na fila
      // — ninguém estimou nada ainda.
      expect(row.triageState).toBe("PENDING_TRIAGE");
      expect(row.queueEnteredAt).toBeNull();
      expect(tokensVivos).toBe(0);
    } else {
      // A triagem passou antes. O vínculo aprovado depois tornou a cobrança
      // inexistente: nenhum link de aprovação pode continuar de pé.
      expect(vinculo.status).toBe("fulfilled");
      expect(row.billingKind).toBe("NON_BILLABLE_PROJECT");
      expect(tokensVivos).toBe(0);
      expect(row.queueEnteredAt).not.toBeNull();
    }

    // Em qualquer dos caminhos: no máximo UMA entrada, e o prazo é coerente
    // com ela.
    if (row.queueEnteredAt) {
      expect(row.slaStartDueAt?.getTime()).toBe(
        prazoEsperado(row.queueEnteredAt, 3).getTime(),
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Prazo congelado e calendário impossível
// ---------------------------------------------------------------------------

describe("prazo congelado", () => {
  it("exceção de calendário criada DEPOIS da entrada não move o prazo", async () => {
    const ticket = await novoChamado();
    await triar(ticket.id, { billable: false, estimatedMinutes: 60 });
    const antes = await lerChamado(ticket.id);

    // Fecha os próximos 10 dias — se o prazo fosse recalculado na leitura,
    // ele andaria.
    const dias = Array.from({ length: 10 }, (_, i) => {
      const d = new Date(Date.now() + i * 24 * 3_600_000);
      return d.toISOString().slice(0, 10);
    });
    await prisma.companyCalendarException.createMany({
      data: dias.map((date) => ({
        tenantId: TENANT_ID,
        date,
        kind: "CLOSED" as const,
        reason: "Recesso de teste",
        createdById: ACTOR_ID,
      })),
    });

    const depois = await lerChamado(ticket.id);
    expect(depois.slaStartDueAt?.getTime()).toBe(
      antes.slaStartDueAt?.getTime(),
    );
    expect(depois.slaStartTargetMinutes).toBe(antes.slaStartTargetMinutes);
  });

  it("mudar a META depois da entrada não reagenda prazo existente", async () => {
    const ticket = await novoChamado();
    await triar(ticket.id, { billable: false, estimatedMinutes: 60 });
    const antes = await lerChamado(ticket.id);

    await prisma.ticketQueueSettings.update({
      where: { tenantId: TENANT_ID },
      data: { slaStandardBusinessDays: 15 },
    });

    expect((await lerChamado(ticket.id)).slaStartDueAt?.getTime()).toBe(
      antes.slaStartDueAt?.getTime(),
    );
  });

  it("calendário sem dia útil alcançável: a triagem se completa, a entrada vale e o prazo fica sem valor", async () => {
    // Todos os próximos 800 dias fechados — nem a âncora nem a contagem
    // conseguem confirmar expediente (o motor tem teto de 366 passos).
    const inicio = new Date(Date.now() - 24 * 3_600_000);
    await prisma.companyCalendarException.createMany({
      data: Array.from({ length: 800 }, (_, i) => ({
        tenantId: TENANT_ID,
        date: new Date(inicio.getTime() + i * 24 * 3_600_000)
          .toISOString()
          .slice(0, 10),
        kind: "CLOSED" as const,
        reason: "Calendário inválido de teste",
        createdById: ACTOR_ID,
      })),
    });
    const ticket = await novoChamado();

    const result = await triar(ticket.id, {
      billable: false,
      estimatedMinutes: 60,
    });

    // A ação de quem tria SEMPRE se completa (CLAUDE.md, "Gravação crítica").
    expect(result.queueEntry.entered).toBe(true);
    expect(result.queueEntry.calendarUnavailable).toBe(true);
    const row = await lerChamado(ticket.id);
    expect(row.triageState).toBe("READY");
    // Entrou na fila (o instante não depende do calendário)…
    expect(row.queueEnteredAt?.getTime()).toBe(row.triagedAt?.getTime());
    // …mas sem prazo inventado.
    expect(row.slaStartDueAt).toBeNull();
    // CORREÇÃO (ajuste entre etapas 4 e 5, 2026-09-22): `slaClass` é
    // PRESERVADO — função pura da prioridade (`priority: "HIGH"` em
    // `TRIAGEM_BASE` → STANDARD), nunca do calendário. Alinhado com o
    // comportamento que `reclassifyQueueEntry` (etapa 5) já tinha para o
    // mesmo cenário.
    expect(row.slaClass).toBe("STANDARD");
    expect(row.slaStartTargetMinutes).toBeNull();
  });

  it("slaClass preservado sem prazo calculável, e o relógio continua NO_SLA (ajuste entre etapas 4 e 5)", async () => {
    const inicio = new Date(Date.now() - 24 * 3_600_000);
    await prisma.companyCalendarException.createMany({
      data: Array.from({ length: 800 }, (_, i) => ({
        tenantId: TENANT_ID,
        date: new Date(inicio.getTime() + i * 24 * 3_600_000)
          .toISOString()
          .slice(0, 10),
        kind: "CLOSED" as const,
        reason: "Calendário inválido de teste",
        createdById: ACTOR_ID,
      })),
    });
    const ticket = await novoChamado();

    // URGENT — para confirmar que a classe preservada é a REAL (derivada da
    // prioridade), não só "sempre STANDARD por acaso" como no teste acima.
    await triar(ticket.id, {
      billable: false,
      estimatedMinutes: 60,
      priority: "URGENT",
    });

    const row = await lerChamado(ticket.id);
    expect(row.slaClass).toBe("URGENT");
    expect(row.slaStartDueAt).toBeNull();

    // O relógio de início (`queue.ts`, puro) decide `NO_SLA` por
    // `!slaStartDueAt`, nunca por `slaClass` — confirmado chamando a MESMA
    // função que a leitura da fila vai usar (etapa 6), não reimplementando
    // a regra aqui.
    const { enteredAt, hasSlaData } = resolveEffectiveQueueEntry({
      id: row.id,
      tenantId: row.tenantId,
      status: row.status,
      deletedAt: row.deletedAt,
      taskStartedAt: null,
      triageState: row.triageState,
      billingKind: row.billingKind,
      deferredUntil: row.deferredUntil,
      triagedAt: row.triagedAt,
      clientDecisionAt: row.clientDecisionAt,
      projectLinkDecisionAt: row.projectLinkDecisionAt,
      persistedEnteredAt: row.queueEnteredAt,
    });
    const clockState = resolveQueueClockState({
      now: new Date(),
      isExecutionAllowedNow: isExecutionAllowed(row),
      enteredAt,
      hasSlaData,
      taskStartedAt: null,
      slaStartDueAt: row.slaStartDueAt,
      riskRatio: null,
      predictedStartAfterDeadline: false,
    });
    expect(clockState).toBe("NO_SLA");
  });
});
