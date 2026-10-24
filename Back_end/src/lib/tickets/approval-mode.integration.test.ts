/**
 * A aprovação configurável por Space, contra o Postgres real.
 *
 * O unitário (`approval-mode.test.ts`) prova a REGRA. Este prova que a
 * triagem de verdade a aplica, grava o snapshot na mesma escrita e não muda
 * de ideia depois:
 *
 * - as três modalidades produzem o estado comercial certo;
 * - `DISABLED` acima do limite continua parado — a autorização financeira
 *   não é dispensável por configuração de espaço;
 * - mudar a configuração depois NÃO libera nem cancela nada que já foi
 *   triado, porque é o snapshot que vale;
 * - o limite continua sendo respeitado sob concorrência real, mesmo com a
 *   aprovação operacional desativada.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/approval-mode.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn(),
    getActiveSpace: vi.fn(),
  };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { setBillableRate } from "@backend/lib/jornada/finance/repository";
import { createTicket, triageTicket } from "./repository";
import type { PublicTicketInput } from "./validation";

const SPACE = "myfamily";
const TENANT_ID = "leadforge";
const LIMIT_CENTS = 200000; // R$ 2.000,00
const RATE_CENTS = 15000; // R$ 150,00/h

/** 60 min × R$150 = R$150 — folgadamente dentro do limite. */
const MINUTOS_DENTRO = 60;
/** 900 min × R$150 = R$2.250 — acima do limite de R$2.000 sozinho. */
const MINUTOS_ACIMA = 900;

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));

const createdTicketIds: string[] = [];
const createdTaskIds: string[] = [];

const TRIAGEM_BASE = {
  priority: "HIGH" as const,
  technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
};

async function novoChamado() {
  const { ticket } = await createTicket({
    space: SPACE,
    type: "suporte",
    subject: `Chamado aprovação ${randomUUID()}`,
    requesterName: "Solicitante Teste",
    requesterEmail: `aprovacao-${randomUUID()}@example.com`,
    priority: "MEDIUM",
    consent: true,
  } as PublicTicketInput);
  createdTicketIds.push(ticket.id);
  if (ticket.taskId) createdTaskIds.push(ticket.taskId);
  return ticket;
}

/**
 * Configura (ou remove) a exigência de aprovação externa do espaço.
 *
 * `null` apaga a LINHA — que é o terceiro estado, distinto de `false`: é o
 * espaço que nunca foi configurado, e deve seguir o comportamento anterior.
 */
async function configurarAprovacao(exigir: boolean | null) {
  if (exigir === null) {
    await prisma.ticketApproverConfig.deleteMany({
      where: { tenantId: TENANT_ID, space: SPACE },
    });
    return;
  }
  await prisma.ticketApproverConfig.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    create: {
      tenantId: TENANT_ID,
      space: SPACE,
      primaryEmail: "aprovador@cliente.test",
      requireExternalApproval: exigir,
    },
    update: { requireExternalApproval: exigir },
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

beforeEach(async () => {
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);
  await definirLimite(LIMIT_CENTS);
  await configurarValorHora();
  await configurarAprovacao(null);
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
  await configurarAprovacao(null);
  await prisma.billableRate.deleteMany({
    where: { tenantId: TENANT_ID, space: SPACE, scope: "SPACE" },
  });
});

describe("sem configuração — comportamento anterior preservado", () => {
  it("dentro do limite libera, e grava o modo LEGADO no snapshot", async () => {
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: MINUTOS_DENTRO,
      billable: true,
    });

    expect(r.approvalMode).toBe("LEGACY_EXPOSURE");
    expect(r.approvalNeed.requiresApproval).toBe(false);
    expect(r.ticket.triageState).toBe("READY");
    expect(r.approvalToken).toBeNull();

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    // O snapshot é gravado mesmo quando não exigiu aprovação: é ele que
    // explica, depois, por que este chamado não foi ao aprovador.
    expect(row.approvalModeAtTriage).toBe("LEGACY_EXPOSURE");
  });

  it("acima do limite vai ao aprovador, como sempre foi", async () => {
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: MINUTOS_ACIMA,
      billable: true,
    });

    expect(r.approvalNeed.reason).toBe("OVER_EXPOSURE_LIMIT");
    expect(r.ticket.triageState).toBe("AWAITING_CLIENT_APPROVAL");
    expect(r.approvalToken).not.toBeNull();
  });
});

describe("modo ATIVADO", () => {
  it("exige aprovação mesmo dentro do limite, e emite o token", async () => {
    await configurarAprovacao(true);
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: MINUTOS_DENTRO,
      billable: true,
    });

    expect(r.approvalMode).toBe("REQUIRED");
    expect(r.approvalNeed.kind).toBe("OPERATIONAL");
    expect(r.approvalNeed.reason).toBe("REQUIRED_BY_CONFIG");
    expect(r.ticket.triageState).toBe("AWAITING_CLIENT_APPROVAL");
    expect(r.approvalToken).not.toBeNull();

    const tokens = await prisma.ticketApprovalToken.count({
      where: { ticketId: ticket.id },
    });
    expect(tokens).toBe(1);
  });
});

describe("modo DESATIVADO", () => {
  it("dentro do limite libera direto, sem acionar ninguém", async () => {
    await configurarAprovacao(false);
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: MINUTOS_DENTRO,
      billable: true,
    });

    expect(r.approvalMode).toBe("DISABLED");
    expect(r.approvalNeed.reason).toBe("DISABLED_BY_CONFIG");
    expect(r.ticket.triageState).toBe("READY");
    expect(r.approvalToken).toBeNull();

    const tokens = await prisma.ticketApprovalToken.count({
      where: { ticketId: ticket.id },
    });
    expect(tokens).toBe(0);
  });

  it("ACIMA do limite continua parado — a autorização financeira não é dispensável", async () => {
    // O caso central: o espaço dispensou a aprovação OPERACIONAL, não o
    // controle de exposição. Se este teste passar a esperar READY, alguém
    // transformou uma preferência de atendimento num jeito silencioso de
    // desligar o limite financeiro.
    await configurarAprovacao(false);
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: MINUTOS_ACIMA,
      billable: true,
    });

    expect(r.approvalMode).toBe("DISABLED");
    expect(r.approvalNeed.kind).toBe("FINANCIAL");
    expect(r.approvalNeed.reason).toBe("OVER_EXPOSURE_LIMIT");
    expect(r.ticket.triageState).toBe("AWAITING_CLIENT_APPROVAL");
    expect(r.approvalToken).not.toBeNull();

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.requiresClientApproval).toBe(true);
    // O snapshot guarda DISABLED mesmo assim: a modalidade do espaço ERA
    // essa; quem travou foi o limite, e o motivo vive na trilha.
    expect(row.approvalModeAtTriage).toBe("DISABLED");
  });

  it("chamado sem cobrança não vai ao aprovador nem consome limite", async () => {
    await configurarAprovacao(false);
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: MINUTOS_ACIMA,
      billable: false,
    });

    expect(r.approvalNeed.reason).toBe("NO_CHARGE");
    expect(r.ticket.triageState).toBe("READY");
    expect(r.approvalToken).toBeNull();
  });
});

describe("mudar a configuração não tem efeito retroativo", () => {
  it("ATIVAR depois NÃO trava um chamado já liberado", async () => {
    await configurarAprovacao(false);
    const ticket = await novoChamado();
    await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: MINUTOS_DENTRO,
      billable: true,
    });

    // O espaço muda de ideia DEPOIS da triagem.
    await configurarAprovacao(true);

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("READY");
    expect(row.requiresClientApproval).toBe(false);
    expect(row.approvalModeAtTriage).toBe("DISABLED");
    const tokens = await prisma.ticketApprovalToken.count({
      where: { ticketId: ticket.id },
    });
    expect(tokens).toBe(0);
  });

  it("DESATIVAR depois NÃO libera um pedido que já está com o aprovador", async () => {
    // O sentido oposto, e o mais perigoso dos dois: desativar a exigência
    // não pode virar um botão que aprova sozinho o que estava pendente.
    await configurarAprovacao(true);
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: MINUTOS_DENTRO,
      billable: true,
    });
    expect(r.ticket.triageState).toBe("AWAITING_CLIENT_APPROVAL");

    await configurarAprovacao(false);

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("AWAITING_CLIENT_APPROVAL");
    expect(row.requiresClientApproval).toBe(true);
    expect(row.approvalModeAtTriage).toBe("REQUIRED");
  });
});

describe("concorrência — o limite resiste mesmo com aprovação desativada", () => {
  it("duas triagens simultâneas não furam o teto juntas", async () => {
    // Cada chamado sozinho cabe (R$1.500 < R$2.000); os dois somados não
    // (R$3.000). Sem o advisory lock por espaço, ambos leriam exposição zero
    // e os dois passariam — e com a aprovação desativada ninguém revisaria
    // depois. O segundo a ser serializado tem que enxergar o primeiro.
    await configurarAprovacao(false);
    const a = await novoChamado();
    const b = await novoChamado();

    const [ra, rb] = await Promise.all([
      triageTicket(a.id, {
        ...TRIAGEM_BASE,
        estimatedMinutes: 600, // R$ 1.500
        billable: true,
      }),
      triageTicket(b.id, {
        ...TRIAGEM_BASE,
        estimatedMinutes: 600, // R$ 1.500
        billable: true,
      }),
    ]);

    const estados = [ra.ticket.triageState, rb.ticket.triageState].sort();
    expect(estados).toEqual(["AWAITING_CLIENT_APPROVAL", "READY"]);

    const travado = ra.ticket.triageState === "READY" ? rb : ra;
    expect(travado.approvalNeed.kind).toBe("FINANCIAL");
    expect(travado.approvalNeed.reason).toBe("OVER_EXPOSURE_LIMIT");
  });
});

describe("para quem vai o pedido de autorização", () => {
  it("com aprovador cadastrado, o pedido é dele — não do solicitante", async () => {
    // Quem autoriza gasto costuma ser alguém do cliente sem conta no painel.
    // Mandar ao solicitante pediria que ele aprovasse a própria conta.
    await configurarAprovacao(true);
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: MINUTOS_DENTRO,
      billable: true,
    });

    expect(r.approvalToken).not.toBeNull();
    expect(r.approverEmail).toBe("aprovador@cliente.test");
  });

  it("sem configuração, não há aprovador — segue o comportamento anterior", async () => {
    // A rota cai no solicitante quando isto é nulo. Inventar um endereço
    // padrão aqui mandaria pedido de autorização de gasto para quem nunca
    // foi indicado.
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM_BASE,
      estimatedMinutes: MINUTOS_ACIMA,
      billable: true,
    });

    expect(r.approvalToken).not.toBeNull();
    expect(r.approverEmail).toBeNull();
  });
});
