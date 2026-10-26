/**
 * Teste de INTEGRAÇÃO da triagem contra o Postgres real — mesma exceção
 * documentada em `repository.integration.test.ts`.
 *
 * Cobre o que só aparece com banco de verdade: snapshot da taxa, soma da
 * exposição, decisão sob concorrência real (advisory lock), consumo
 * single-use do token e o bloqueio de execução da Task vinculada.
 *
 * Como rodar localmente:
 *   npm run test -- tickets/triage.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    // Só declara os mocks; os valores são definidos pelos `vi.spyOn` abaixo,
    // que já têm acesso a `getSpace` do módulo de config.
    getActiveSpaceId: vi.fn(),
    getActiveSpace: vi.fn(),
  };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { ConflictError } from "@backend/lib/api";
import { setBillableRate } from "@backend/lib/jornada/finance/repository";
import {
  applyClientDecision,
  createTicket,
  openTicketExposureCents,
  resolveTicketHourlyRateCents,
  triageTicket,
} from "./repository";
import { hashApprovalToken, peekApprovalToken } from "./approval";
import {
  startTimerSession,
  moveTask,
  updateTask,
} from "@backend/lib/tarefas/repository";
import type { PublicTicketInput } from "./validation";

const SPACE = "myfamily";
const TENANT_ID = "leadforge";
const LIMIT_CENTS = 200000; // R$ 2.000,00
const RATE_CENTS = 15000; // R$ 150,00/h

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));

const createdTicketIds: string[] = [];
const createdTaskIds: string[] = [];

function minimalInput(
  overrides: Partial<PublicTicketInput> = {},
): PublicTicketInput {
  return {
    space: SPACE,
    type: "suporte",
    subject: `Chamado triagem ${randomUUID()}`,
    requesterName: "Solicitante Teste",
    requesterEmail: `triagem-${randomUUID()}@example.com`,
    priority: "MEDIUM",
    consent: true,
    ...overrides,
  } as PublicTicketInput;
}

async function novoChamado(overrides: Partial<PublicTicketInput> = {}) {
  const { ticket } = await createTicket(minimalInput(overrides));
  createdTicketIds.push(ticket.id);
  if (ticket.taskId) createdTaskIds.push(ticket.taskId);
  return ticket;
}

/** Taxa padrão do espaço, com vigência bem no passado. */
async function configurarValorHora(cents = RATE_CENTS) {
  await prisma.billableRate.deleteMany({
    where: { tenantId: TENANT_ID, space: SPACE, scope: "SPACE" },
  });
  await setBillableRate({
    scope: "SPACE",
    billableCentsPerHour: cents,
    effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
    space: SPACE,
  });
}

async function removerValorHora() {
  await prisma.billableRate.deleteMany({
    where: { tenantId: TENANT_ID, space: SPACE, scope: "SPACE" },
  });
}

async function definirLimite(cents: number) {
  await prisma.pricingSettings.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    create: {
      tenantId: TENANT_ID,
      space: SPACE,
      ticketOpenExposureLimitCents: cents,
    },
    update: { ticketOpenExposureLimitCents: cents },
  });
}

/** Recusar exige motivo (regra do briefing); o texto em si é irrelevante aqui. */
const MOTIVO_RECUSA = "Valor acima do orçamento deste mês.";

const TRIAGEM_BASE = {
  priority: "HIGH" as const,
  technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
};

beforeEach(async () => {
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);
  await definirLimite(LIMIT_CENTS);
  await configurarValorHora();
});

afterEach(async () => {
  const ticketIds = createdTicketIds.splice(0);
  const taskIds = createdTaskIds.splice(0);
  if (ticketIds.length) {
    await prisma.ticketApprovalToken.deleteMany({
      where: { ticketId: { in: ticketIds } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: ticketIds } },
    });
  }
  if (taskIds.length) {
    await prisma.taskActiveSession.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  if (ticketIds.length) {
    await prisma.ticket.deleteMany({ where: { id: { in: ticketIds } } });
  }
  await removerValorHora();
});

describe("abertura do chamado — SLA e estado inicial", () => {
  it("nasce PENDING_TRIAGE com prazo = abertura + SLA configurado", async () => {
    const ticket = await novoChamado();

    expect(ticket.triageState).toBe("PENDING_TRIAGE");
    expect(ticket.triageDueAt).not.toBeNull();

    const settings = await prisma.pricingSettings.findUniqueOrThrow({
      where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    });
    const esperado =
      ticket.createdAt.getTime() + settings.ticketTriageSlaHours * 3600_000;
    // Tolerância de 1s: createdAt e o cálculo do prazo são dois `new Date()`.
    expect(
      Math.abs((ticket.triageDueAt as Date).getTime() - esperado),
    ).toBeLessThan(1000);
  });

  it("o SLA é CONGELADO na abertura — mudar a configuração não reagenda chamado antigo", async () => {
    const ticket = await novoChamado();
    const prazoOriginal = (ticket.triageDueAt as Date).getTime();

    await prisma.pricingSettings.update({
      where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
      data: { ticketTriageSlaHours: 96 },
    });

    const relido = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect((relido.triageDueAt as Date).getTime()).toBe(prazoOriginal);

    await prisma.pricingSettings.update({
      where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
      data: { ticketTriageSlaHours: 24 },
    });
  });

  it("não tem estimativa, taxa nem exposição antes da triagem", async () => {
    const ticket = await novoChamado();
    expect(ticket.estimatedMinutes).toBeNull();
    expect(ticket.hourlyRateCentsSnapshot).toBeNull();
    expect(ticket.estimatedAmountCents).toBeNull();
    expect(ticket.billable).toBeNull(); // nunca "cortesia por omissão"
  });

  it("guarda a referência de projeto como TEXTO, sem vínculo", async () => {
    const ticket = await novoChamado({
      projectReference: "Projeto Integração B2B",
    } as Partial<PublicTicketInput>);
    expect(ticket.projectReference).toBe("Projeto Integração B2B");
    // Vira PEDIDO aguardando análise — nunca um projeto escolhido.
    expect(ticket.projectLinkState).toBe("REQUESTED");
    expect(ticket.projectLinkRequestedAt).not.toBeNull();
    expect(ticket.projectPlanId).toBeNull();
  });

  it("marcar 'relacionado a projeto' sem nome também gera pedido de vínculo", async () => {
    const ticket = await novoChamado({
      relatedToProject: true,
    } as Partial<PublicTicketInput>);
    expect(ticket.projectLinkState).toBe("REQUESTED");
    expect(ticket.projectReference).toBeNull();
  });

  it("sem indicação de projeto, não há pedido de vínculo", async () => {
    const ticket = await novoChamado();
    expect(ticket.projectLinkState).toBe("NONE");
    expect(ticket.projectLinkRequestedAt).toBeNull();
  });
});

describe("valor/hora — sem configuração, triagem faturável não conclui", () => {
  it("recusa concluir como faturável e NÃO altera o chamado", async () => {
    await removerValorHora();
    const ticket = await novoChamado();

    await expect(
      triageTicket(ticket.id, {
        ...TRIAGEM_BASE,
        estimatedMinutes: 60,
        billable: true,
      }),
    ).rejects.toThrow(/valor\/hora/i);

    const relido = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(relido.triageState).toBe("PENDING_TRIAGE");
    expect(relido.triagedAt).toBeNull();
  });

  it("mas NÃO faturável conclui normalmente sem taxa configurada", async () => {
    await removerValorHora();
    const ticket = await novoChamado();

    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: false,
    });

    expect(r.ticket.triageState).toBe("READY");
    expect(r.ticket.status).toBe("IN_QUEUE");
    expect(r.ticket.hourlyRateCentsSnapshot).toBeNull();
    expect(r.ticket.estimatedAmountCents).toBeNull();
  });

  it("nunca cai em R$ 0 como fallback", async () => {
    await removerValorHora();
    const ticket = await novoChamado();
    await expect(
      triageTicket(ticket.id, {
        ...TRIAGEM_BASE,
        estimatedMinutes: 60,
        billable: true,
      }),
    ).rejects.toThrow();

    const relido = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(relido.estimatedAmountCents).not.toBe(0);
    expect(relido.estimatedAmountCents).toBeNull();
  });
});

describe("snapshot da taxa e da estimativa", () => {
  it("congela a taxa vigente e calcula 90min × R$150 = R$225", async () => {
    const ticket = await novoChamado();

    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 90,
      billable: true,
    });

    expect(r.ticket.hourlyRateCentsSnapshot).toBe(RATE_CENTS);
    expect(r.ticket.estimatedAmountCents).toBe(22500);
    expect(r.ticket.triagedAt).not.toBeNull();
  });

  it("taxa NOVA depois da triagem não repreça o chamado antigo", async () => {
    const ticket = await novoChamado();
    await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });

    // Nova vigência, valor diferente.
    await setBillableRate({
      scope: "SPACE",
      billableCentsPerHour: 30000,
      effectiveFrom: new Date(),
      space: SPACE,
    });

    const relido = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(relido.hourlyRateCentsSnapshot).toBe(RATE_CENTS);
    expect(relido.estimatedAmountCents).toBe(15000);
  });

  it("triar duas vezes o mesmo chamado é recusado — decisão não se sobrescreve sozinha", async () => {
    const ticket = await novoChamado();
    await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });

    await expect(
      triageTicket(ticket.id, {
        ...TRIAGEM_BASE,
        estimatedMinutes: 600,
        billable: true,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

async function definirValoresPadrao(data: {
  projectHourlyRateCents?: number | null;
  ticketHourlyRateCents?: number | null;
}) {
  await prisma.pricingSettings.update({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    data,
  });
}

describe("Hora de Chamado × Hora de Projeto", () => {
  afterEach(async () => {
    await definirValoresPadrao({
      projectHourlyRateCents: null,
      ticketHourlyRateCents: null,
    });
  });

  it("chamado novo recebe a Hora de Chamado na triagem (não a de Projeto nem a legada)", async () => {
    await definirValoresPadrao({
      projectHourlyRateCents: 15000,
      ticketHourlyRateCents: 20000,
    });
    await configurarValorHora(9000);
    const ticket = await novoChamado();

    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 90,
      billable: true,
    });

    expect(r.ticket.hourlyRateCentsSnapshot).toBe(20000);
    expect(r.ticket.estimatedAmountCents).toBe(30000);
  });

  it("alterar a Hora de Chamado depois não muda o snapshot antigo; o chamado novo usa o valor novo", async () => {
    await definirValoresPadrao({ ticketHourlyRateCents: 20000 });
    const antigo = await novoChamado();
    await triageTicket(antigo.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });

    await definirValoresPadrao({ ticketHourlyRateCents: 30000 });
    const novo = await novoChamado();
    const r = await triageTicket(novo.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });

    const relido = await prisma.ticket.findUniqueOrThrow({
      where: { id: antigo.id },
    });
    expect(relido.hourlyRateCentsSnapshot).toBe(20000);
    expect(relido.estimatedAmountCents).toBe(20000);
    expect(r.ticket.hourlyRateCentsSnapshot).toBe(30000);
  });

  it("Hora de Projeto sozinha nunca vale para chamado", async () => {
    await removerValorHora();
    await definirValoresPadrao({ projectHourlyRateCents: 15000 });
    const ticket = await novoChamado();

    await expect(
      triageTicket(ticket.id, {
        ...TRIAGEM_BASE,
        estimatedMinutes: 60,
        billable: true,
      }),
    ).rejects.toThrow(/Hora de Chamado/);
    expect(await resolveTicketHourlyRateCents(SPACE, null)).toBeNull();
  });

  it("sem Hora de Chamado (null ou 0), vale o valor/hora legado do espaço", async () => {
    await definirValoresPadrao({ ticketHourlyRateCents: 0 });
    const ticket = await novoChamado();

    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });

    expect(r.ticket.hourlyRateCentsSnapshot).toBe(RATE_CENTS);
    expect(await resolveTicketHourlyRateCents(SPACE, null)).toBe(RATE_CENTS);
  });
});

describe("exposição aberta", () => {
  it("soma só faturável em aberto; não faturável fica fora", async () => {
    const a = await novoChamado();
    await triageTicket(a.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    }); // R$ 150
    const b = await novoChamado();
    await triageTicket(b.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 600,
      billable: false,
    }); // fora

    await expect(openTicketExposureCents(prisma, SPACE)).resolves.toBe(15000);
  });

  it("chamado ENCERRADO sai da exposição", async () => {
    const a = await novoChamado();
    await triageTicket(a.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });
    await expect(openTicketExposureCents(prisma, SPACE)).resolves.toBe(15000);

    await prisma.ticket.update({
      where: { id: a.id },
      data: { status: "CLOSED" },
    });
    await expect(openTicketExposureCents(prisma, SPACE)).resolves.toBe(0);
  });

  it("chamado CANCELADO sai da exposição", async () => {
    const a = await novoChamado();
    await triageTicket(a.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });
    await prisma.ticket.update({
      where: { id: a.id },
      data: { status: "CANCELLED" },
    });
    await expect(openTicketExposureCents(prisma, SPACE)).resolves.toBe(0);
  });

  it("chamado ainda não triado não entra (não tem estimativa)", async () => {
    await novoChamado();
    await expect(openTicketExposureCents(prisma, SPACE)).resolves.toBe(0);
  });

  it("chamado de OUTRO espaço não entra na conta", async () => {
    const a = await novoChamado();
    await triageTicket(a.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });

    await expect(openTicketExposureCents(prisma, "marketing")).resolves.toBe(0);
  });
});

describe("decisão de aprovação", () => {
  it("abaixo do limite: READY, sem token", async () => {
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60, // R$ 150
      billable: true,
    });

    expect(r.ticket.triageState).toBe("READY");
    expect(r.ticket.requiresClientApproval).toBe(false);
    expect(r.approvalToken).toBeNull();
  });

  it("EXATAMENTE no limite: ainda READY", async () => {
    await definirLimite(15000); // R$ 150,00
    const ticket = await novoChamado();

    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60, // exatamente R$ 150,00
      billable: true,
    });

    expect(r.decision.projectedExposureCents).toBe(15000);
    expect(r.ticket.triageState).toBe("READY");
  });

  it("acima do limite: AWAITING_CLIENT_APPROVAL, com token e snapshot da exposição", async () => {
    await definirLimite(10000); // R$ 100,00
    const ticket = await novoChamado();

    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60, // R$ 150,00 > R$ 100,00
      billable: true,
    });

    expect(r.ticket.triageState).toBe("AWAITING_CLIENT_APPROVAL");
    expect(r.ticket.status).toBe("OPEN");
    expect(r.ticket.requiresClientApproval).toBe(true);
    expect(r.approvalToken).toBeTruthy();
    expect(r.ticket.exposureLimitCentsSnapshot).toBe(10000);
    expect(r.ticket.exposureAtTriageCents).toBe(0);
  });

  it("chamado NÃO faturável nunca exige aprovação, mesmo com exposição estourada", async () => {
    await definirLimite(1); // R$ 0,01 — qualquer coisa estouraria
    const ticket = await novoChamado();

    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 600,
      billable: false,
    });

    expect(r.ticket.triageState).toBe("READY");
    expect(r.ticket.status).toBe("IN_QUEUE");
    expect(r.approvalToken).toBeNull();
  });

  it("o token só existe como HASH no banco", async () => {
    await definirLimite(10000);
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });
    const token = r.approvalToken as string;

    const rows = await prisma.ticketApprovalToken.findMany({
      where: { ticketId: ticket.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(hashApprovalToken(token));
    // O valor cru NUNCA aparece no registro.
    expect(JSON.stringify(rows[0])).not.toContain(token);
  });
});

describe("concorrência do limite", () => {
  it("duas triagens simultâneas NÃO passam as duas usando a mesma exposição", async () => {
    // Limite R$ 200. Exposição atual 0. Dois chamados de R$ 150 cada:
    // isolados, ambos "cabem". Somados, o segundo estoura. Sem o lock por
    // espaço, os dois leriam exposição 0 e ambos sairiam liberados.
    await definirLimite(20000);
    const a = await novoChamado();
    const b = await novoChamado();

    const [ra, rb] = await Promise.all([
      triageTicket(a.id, {
        ...TRIAGEM_BASE,
        estimatedMinutes: 60,
        billable: true,
      }),
      triageTicket(b.id, {
        ...TRIAGEM_BASE,
        estimatedMinutes: 60,
        billable: true,
      }),
    ]);

    const estados = [ra.ticket.triageState, rb.ticket.triageState].sort();
    expect(estados).toEqual(["AWAITING_CLIENT_APPROVAL", "READY"]);

    // E a exposição final reflete os dois (R$ 300), não um deles.
    await expect(openTicketExposureCents(prisma, SPACE)).resolves.toBe(30000);
  });
});

describe("decisão do solicitante", () => {
  async function chamadoAguardandoAprovacao() {
    await definirLimite(10000);
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });
    return { ticket, token: r.approvalToken as string };
  }

  it("aprovar move para APPROVED e registra IP/User-Agent", async () => {
    const { token } = await chamadoAguardandoAprovacao();

    const res = await applyClientDecision({
      token,
      decision: "APPROVED",
      ip: "203.0.113.9",
      userAgent: "Mozilla/5.0 (teste)",
    });

    expect(res.outcome).toBe("APPLIED");
    if (res.outcome !== "APPLIED") return;
    expect(res.ticket.triageState).toBe("APPROVED");
    expect(res.ticket.clientDecisionAt).not.toBeNull();

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: res.ticket.id },
    });
    expect(row.clientDecisionIp).toBe("203.0.113.9");
    expect(row.clientDecisionUserAgent).toBe("Mozilla/5.0 (teste)");
  });

  it("rejeitar move para REJECTED e preserva o chamado e a Task", async () => {
    const { ticket, token } = await chamadoAguardandoAprovacao();

    const res = await applyClientDecision({
      token,
      decision: "REJECTED",
      reason: MOTIVO_RECUSA,
    });
    expect(res.outcome).toBe("APPLIED");

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("REJECTED");
    expect(row.deletedAt).toBeNull(); // nada é apagado
    await expect(
      prisma.task.count({ where: { id: ticket.taskId as string } }),
    ).resolves.toBe(1);
  });

  it("token REUTILIZADO não decide de novo", async () => {
    const { token } = await chamadoAguardandoAprovacao();
    await applyClientDecision({ token, decision: "APPROVED" });

    const segunda = await applyClientDecision({
      token,
      decision: "REJECTED",
      reason: MOTIVO_RECUSA,
    });
    expect(segunda.outcome).toBe("ALREADY_USED");
  });

  it("uma segunda decisão não sobrescreve a primeira", async () => {
    const { ticket, token } = await chamadoAguardandoAprovacao();
    await applyClientDecision({ token, decision: "APPROVED" });
    await applyClientDecision({
      token,
      decision: "REJECTED",
      reason: MOTIVO_RECUSA,
    });

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("APPROVED");
  });

  it("dois cliques SIMULTÂNEOS no mesmo link produzem UMA decisão", async () => {
    const { token } = await chamadoAguardandoAprovacao();

    const results = await Promise.all([
      applyClientDecision({ token, decision: "APPROVED" }),
      applyClientDecision({ token, decision: "APPROVED" }),
    ]);

    const aplicadas = results.filter((r) => r.outcome === "APPLIED");
    expect(aplicadas).toHaveLength(1);
  });

  it("token EXPIRADO não aprova", async () => {
    const { ticket, token } = await chamadoAguardandoAprovacao();
    await prisma.ticketApprovalToken.updateMany({
      where: { ticketId: ticket.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await applyClientDecision({ token, decision: "APPROVED" });
    expect(res.outcome).toBe("EXPIRED");

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("AWAITING_CLIENT_APPROVAL");
  });

  it("token inexistente não decide nada", async () => {
    const res = await applyClientDecision({
      token: "a".repeat(64),
      decision: "APPROVED",
    });
    expect(res.outcome).toBe("NOT_FOUND");
  });

  it("peek não consome o token", async () => {
    const { token } = await chamadoAguardandoAprovacao();

    await expect(peekApprovalToken(token)).resolves.toMatchObject({
      state: "VALID",
    });
    await expect(peekApprovalToken(token)).resolves.toMatchObject({
      state: "VALID",
    });
    const res = await applyClientDecision({ token, decision: "APPROVED" });
    expect(res.outcome).toBe("APPLIED");
  });
});

describe("bloqueio de execução da Task do chamado", () => {
  const USER_ID = "user-triagem-test";

  async function garantirUsuario() {
    return prisma.user.upsert({
      where: { id: USER_ID },
      update: {},
      create: {
        id: USER_ID,
        email: `triagem-user-${randomUUID()}@example.com`,
        password: "hash-de-teste-nao-real",
        name: "Executor de teste",
        role: "colaborador",
        spaces: [SPACE],
      },
      select: { id: true },
    });
  }

  it("sem triagem: timer bloqueado", async () => {
    const user = await garantirUsuario();
    const ticket = await novoChamado();

    await expect(
      startTimerSession(ticket.taskId as string, user.id, "HUMAN", SPACE),
    ).rejects.toThrow(/triagem/i);
  });

  it("sem triagem: mover para IN_PROGRESS bloqueado", async () => {
    const ticket = await novoChamado();

    await expect(
      moveTask(ticket.taskId as string, "IN_PROGRESS", 0),
    ).rejects.toThrow(/triagem/i);
  });

  it("sem triagem: PATCH de status para IN_PROGRESS bloqueado", async () => {
    const ticket = await novoChamado();

    await expect(
      updateTask(ticket.taskId as string, { status: "IN_PROGRESS" }, SPACE),
    ).rejects.toThrow(/triagem/i);
  });

  it("aguardando aprovação: timer bloqueado com a mensagem da aprovação", async () => {
    const user = await garantirUsuario();
    await definirLimite(10000);
    const ticket = await novoChamado();
    await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });

    await expect(
      startTimerSession(ticket.taskId as string, user.id, "HUMAN", SPACE),
    ).rejects.toThrow(/aprovação/i);
  });

  it("recusado: execução continua bloqueada", async () => {
    const user = await garantirUsuario();
    await definirLimite(10000);
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });
    await applyClientDecision({
      token: r.approvalToken as string,
      decision: "REJECTED",
      reason: MOTIVO_RECUSA,
    });

    await expect(
      startTimerSession(ticket.taskId as string, user.id, "HUMAN", SPACE),
    ).rejects.toThrow(/recusou/i);
  });

  it("READY libera o timer", async () => {
    const user = await garantirUsuario();
    const ticket = await novoChamado();
    await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });

    const session = await startTimerSession(
      ticket.taskId as string,
      user.id,
      "HUMAN",
      SPACE,
    );
    expect(session.taskId).toBe(ticket.taskId);
  });

  it("APPROVED libera o timer — mas aprovar NÃO inicia nada sozinho", async () => {
    const user = await garantirUsuario();
    await definirLimite(10000);
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: 60,
      billable: true,
    });
    await applyClientDecision({
      token: r.approvalToken as string,
      decision: "APPROVED",
    });

    // Aprovar libera execução e promove o chamado para Em andamento — sem
    // abrir timer nem mover a Task sozinha.
    await expect(
      prisma.taskActiveSession.count({
        where: { taskId: ticket.taskId as string },
      }),
    ).resolves.toBe(0);
    const task = await prisma.task.findUniqueOrThrow({
      where: { id: ticket.taskId as string },
    });
    expect(task.status).toBe(getSpace(SPACE).board.defaultStatus);
    const approved = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(approved.status).toBe("IN_QUEUE");

    const session = await startTimerSession(
      ticket.taskId as string,
      user.id,
      "HUMAN",
      SPACE,
    );
    expect(session.taskId).toBe(ticket.taskId);
    const afterPlay = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(afterPlay.status).toBe("IN_PROGRESS");
  });

  it("Task COMUM (sem chamado) nunca é afetada", async () => {
    const user = await garantirUsuario();
    const task = await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: `Tarefa comum ${randomUUID()}`,
        status: "TODO",
        position: 0,
      },
      select: { id: true },
    });
    createdTaskIds.push(task.id);

    const session = await startTimerSession(task.id, user.id, "HUMAN", SPACE);
    expect(session.taskId).toBe(task.id);
  });
});
