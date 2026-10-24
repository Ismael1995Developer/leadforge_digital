/**
 * Adiamento e encaminhamento ao segundo aprovador, contra o Postgres real.
 *
 * O unitário (`approval-decision.test.ts`) prova as REGRAS. Aqui se prova o
 * que só aparece com banco:
 *
 * - adiar grava data e motivo, e o chamado continua travado até a data;
 * - um chamado adiado CONTINUA ocupando exposição — adiar é aprovar para
 *   mais tarde, e tirá-lo da conta abriria espaço para furar o teto;
 * - o encaminhamento respeita o prazo em horas ÚTEIS, é idempotente, e
 *   deixa o link do principal inutilizável;
 * - se o e-mail falhar, NADA do encaminhamento persiste — o link do
 *   principal continua valendo e o próximo ciclo tenta de novo;
 * - a varredura só enxerga o tenant `leadforge` (D18, etapa 10): chamado de
 *   outro tenant não é encaminhado, não tem o link do principal superado e
 *   nem sequer é contado entre os legados.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/escalation.integration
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
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...actual, sendEmail: vi.fn() };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { sendEmail } from "@backend/lib/email/sender";
import { setBillableRate } from "@backend/lib/jornada/finance/repository";
import {
  applyClientDecision,
  createTicket,
  openTicketExposureCents,
  triageTicket,
} from "./repository";
import { peekApprovalToken } from "./approval";
import { runTicketApprovalEscalationSweep } from "./escalation";
import { executionBlockReason } from "./triage";
import type { PublicTicketInput } from "./validation";

const SPACE = "myfamily";
const TENANT_ID = "leadforge";
/** Um tenant que NÃO é o dos Tickets — D18/etapa 10. Sufixo aleatório para
 *  duas execuções da suíte nunca disputarem a mesma linha. */
const OUTRO_TENANT = `outro-${randomUUID().slice(0, 8)}`;
const RATE_CENTS = 15000;
const PRINCIPAL = "principal@cliente.test";
const SECUNDARIO = "secundario@cliente.test";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));

const createdTicketIds: string[] = [];
const createdTaskIds: string[] = [];

const TRIAGEM = {
  priority: "HIGH" as const,
  technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
  estimatedMinutes: 60,
  billable: true,
};

async function novoChamado() {
  const { ticket } = await createTicket({
    space: SPACE,
    type: "suporte",
    subject: `Chamado escalonamento ${randomUUID()}`,
    requesterName: "Solicitante Teste",
    requesterEmail: `escal-${randomUUID()}@example.com`,
    priority: "MEDIUM",
    consent: true,
  } as PublicTicketInput);
  createdTicketIds.push(ticket.id);
  if (ticket.taskId) createdTaskIds.push(ticket.taskId);
  return ticket;
}

/** Exige aprovação sempre, para todo chamado faturável cair no aprovador. */
async function configurar(opts: {
  secundario?: string | null;
  horas?: number;
  horasUteis?: boolean;
}) {
  const data = {
    primaryEmail: PRINCIPAL,
    secondaryEmail:
      opts.secundario === undefined ? SECUNDARIO : opts.secundario,
    requireExternalApproval: true,
    responseDeadlineHours: opts.horas ?? 48,
    countBusinessHoursOnly: opts.horasUteis ?? true,
    businessDays: [1, 2, 3, 4, 5],
    businessStart: "08:00",
    businessEnd: "18:00",
    timezone: "America/Sao_Paulo",
  };
  await prisma.ticketApproverConfig.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    create: { tenantId: TENANT_ID, space: SPACE, ...data },
    update: data,
  });
}

/**
 * O tempo passa — sem tocar em nenhum dado.
 *
 * O prazo do pedido é um INSTANTE congelado na emissão (`escalationDueAt`),
 * então "esperar" não é envelhecer a linha: é a varredura rodar num `now`
 * posterior. Mexer no banco para simular o tempo adulteraria justamente a
 * coluna que a suíte inteira existe para provar que é imutável.
 */
let agoraSimulada: Date | null = null;
function passarTempo(horas: number) {
  agoraSimulada = new Date(Date.now() + horas * 3_600_000);
}
function varrer(
  extra: Partial<Parameters<typeof runTicketApprovalEscalationSweep>[0]> = {},
) {
  return runTicketApprovalEscalationSweep({
    now: agoraSimulada ?? new Date(),
    ...extra,
  });
}

beforeEach(async () => {
  agoraSimulada = null;
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true } as never);
  await prisma.pricingSettings.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    create: {
      tenantId: TENANT_ID,
      space: SPACE,
      ticketOpenExposureLimitCents: 200000,
    },
    update: { ticketOpenExposureLimitCents: 200000 },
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
  await configurar({});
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
  await prisma.ticketApproverConfig.deleteMany({
    where: { tenantId: TENANT_ID, space: SPACE },
  });
  await prisma.billableRate.deleteMany({
    where: { tenantId: TENANT_ID, space: SPACE, scope: "SPACE" },
  });
});

describe("adiar", () => {
  it("grava data e motivo, e a execução continua travada até lá", async () => {
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, TRIAGEM);
    expect(r.approvalToken).not.toBeNull();

    const amanha = new Date(Date.now() + 5 * 24 * 3_600_000);
    const ymd = amanha.toISOString().slice(0, 10);
    const aplicado = await applyClientDecision({
      token: r.approvalToken!,
      decision: "DEFERRED",
      reason: "Sem orçamento neste mês; retomar depois.",
      deferredUntil: ymd,
    });
    expect(aplicado.outcome).toBe("APPLIED");

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("DEFERRED");
    expect(row.decisionReason).toBe("Sem orçamento neste mês; retomar depois.");
    expect(row.deferredUntil).not.toBeNull();
    // Quem decidiu fica gravado pelo link usado — é o que distingue
    // principal de secundário no histórico.
    expect(row.decidedByApproverEmail).toBe(PRINCIPAL);

    // A execução segue bloqueada ATÉ a data: adiar é aprovar para depois.
    expect(
      executionBlockReason({
        triageState: row.triageState,
        billingKind: row.billingKind,
        deferredUntil: row.deferredUntil,
      }),
    ).toMatch(/adiado/i);
  });

  it("chamado adiado CONTINUA ocupando exposição", async () => {
    // Se saísse da conta, adiar um chamado grande abriria espaço para triar
    // outros até o teto — e na data adiada a exposição real estouraria.
    //
    // Compara ANTES × DEPOIS de adiar, e não um valor absoluto: um
    // `>= 15000` passaria por sobra de outra suíte mesmo com o adiado fora
    // da conta. Só a igualdade prova que o adiado continua contando.
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, TRIAGEM);
    const antes = await openTicketExposureCents(prisma, SPACE);
    expect(antes).toBeGreaterThanOrEqual(15000);

    await applyClientDecision({
      token: r.approvalToken!,
      decision: "DEFERRED",
      reason: "Retomar no próximo trimestre.",
      deferredUntil: new Date(Date.now() + 10 * 24 * 3_600_000)
        .toISOString()
        .slice(0, 10),
    });

    const depois = await openTicketExposureCents(prisma, SPACE);
    expect(depois).toBe(antes);

    // E a recusa, ao contrário, SAI da conta — não será executado.
    const outro = await novoChamado();
    const r2 = await triageTicket(outro.id, TRIAGEM);
    const comOutro = await openTicketExposureCents(prisma, SPACE);
    expect(comOutro).toBe(antes + 15000);
    await applyClientDecision({
      token: r2.approvalToken!,
      decision: "REJECTED",
      reason: "Valor acima do orçamento deste mês.",
    });
    expect(await openTicketExposureCents(prisma, SPACE)).toBe(antes);
  });

  it("recusa sem motivo é rejeitada pelo BACKEND, não só pela tela", async () => {
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, TRIAGEM);

    await expect(
      applyClientDecision({ token: r.approvalToken!, decision: "REJECTED" }),
    ).rejects.toThrow(/motivo/i);

    // E o link NÃO foi gasto: o erro é de quem preenche, não do chamado.
    const estado = await peekApprovalToken(r.approvalToken!);
    expect(estado.state).toBe("VALID");
  });
});

describe("encaminhamento ao segundo aprovador", () => {
  it("não encaminha antes do prazo", async () => {
    const ticket = await novoChamado();
    await triageTicket(ticket.id, TRIAGEM);
    passarTempo(2); // 2h — longe das 48h úteis

    const r = await varrer();
    expect(r.escalated).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("encaminha depois do prazo: e-mail ao secundário, link do principal morto", async () => {
    const ticket = await novoChamado();
    await triageTicket(ticket.id, TRIAGEM);
    const principal = await prisma.ticketApprovalToken.findFirstOrThrow({
      where: { ticketId: ticket.id, approverOrder: 1 },
    });
    // 20 dias cobrem 48h úteis com folga, em qualquer dia da semana em que
    // o teste rode — sem depender do calendário.
    passarTempo(20 * 24);

    const r = await varrer();
    expect(r.escalated).toBe(1);

    const enviado = vi.mocked(sendEmail).mock.calls[0][0];
    expect(enviado.to).toBe(SECUNDARIO);
    expect(enviado.html).toMatch(/encaminhado a você/i);

    const depois = await prisma.ticketApprovalToken.findUniqueOrThrow({
      where: { id: principal.id },
    });
    expect(depois.supersededAt).not.toBeNull();
    expect(depois.supersededReason).toBe("ESCALATED_TO_SECONDARY");

    const novo = await prisma.ticketApprovalToken.findFirstOrThrow({
      where: { ticketId: ticket.id, approverOrder: 2 },
    });
    expect(novo.approverEmail).toBe(SECUNDARIO);

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.approvalEscalatedAt).not.toBeNull();
    // Encaminhar NÃO decide nada: o chamado continua esperando aval.
    expect(row.triageState).toBe("AWAITING_CLIENT_APPROVAL");
  });

  /**
   * D18 / etapa 10 — a varredura é do tenant `leadforge`, e só dele.
   *
   * Dois chamados IDÊNTICOS e igualmente vencidos; só o `tenantId` difere.
   * O par prova as duas metades ao mesmo tempo: que o filtro exclui o
   * estranho e que não quebrou quem deve passar. Um teste só com o chamado
   * de outro tenant passaria até se a varredura parasse de encaminhar
   * qualquer coisa.
   *
   * O tenant é trocado DEPOIS da triagem, de propósito: assim o chamado
   * intruso tem token de principal, snapshot e `escalationDueAt` reais —
   * candidato perfeito em tudo, menos no tenant. `Ticket.tenantId` não tem
   * FK (ver `schema.prisma`), então não há linha de `Tenant` a criar.
   */
  it("D18: chamado de outro tenant é ignorado, e o do leadforge segue encaminhando", async () => {
    const intruso = await novoChamado();
    await triageTicket(intruso.id, TRIAGEM);
    const proprio = await novoChamado();
    await triageTicket(proprio.id, TRIAGEM);

    await prisma.ticket.update({
      where: { id: intruso.id },
      data: { tenantId: OUTRO_TENANT },
    });
    passarTempo(20 * 24);

    const r = await varrer();

    // Exatamente um: o do `leadforge`.
    expect(r.escalated).toBe(1);
    expect(r.checked).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);

    const intrusoDepois = await prisma.ticket.findUniqueOrThrow({
      where: { id: intruso.id },
    });
    expect(intrusoDepois.approvalEscalatedAt).toBeNull();
    const tokensIntruso = await prisma.ticketApprovalToken.count({
      where: { ticketId: intruso.id, approverOrder: 2 },
    });
    expect(tokensIntruso).toBe(0);
    // O link do principal do intruso continua VÁLIDO — não foi superado por
    // uma varredura que nem deveria tê-lo visto.
    const principalIntruso = await prisma.ticketApprovalToken.findFirstOrThrow({
      where: { ticketId: intruso.id, approverOrder: 1 },
    });
    expect(principalIntruso.supersededAt).toBeNull();

    const proprioDepois = await prisma.ticket.findUniqueOrThrow({
      where: { id: proprio.id },
    });
    expect(proprioDepois.approvalEscalatedAt).not.toBeNull();
  });

  /**
   * A contagem de legados é informativa, mas sai no corpo da resposta do
   * cron — contar pedidos de outro tenant ali vazaria a existência deles.
   * Mesma consulta-base (`aguardando`), então o filtro protege as duas.
   */
  it("D18: legado de outro tenant não entra em legacyWithoutSnapshot", async () => {
    const intruso = await novoChamado();
    await triageTicket(intruso.id, TRIAGEM);
    // Legado = pedido anterior ao snapshot existir.
    await prisma.ticketApprovalToken.updateMany({
      where: { ticketId: intruso.id, approverOrder: 1 },
      data: { escalationSnapshotAt: null },
    });
    await prisma.ticket.update({
      where: { id: intruso.id },
      data: { tenantId: OUTRO_TENANT },
    });

    const comIntruso = await varrer();

    await prisma.ticket.update({
      where: { id: intruso.id },
      data: { tenantId: TENANT_ID },
    });
    const semIntruso = await varrer();

    // A MESMA linha só é contada quando pertence ao `leadforge`.
    expect(semIntruso.legacyWithoutSnapshot).toBe(
      comIntruso.legacyWithoutSnapshot + 1,
    );
  });

  it("é idempotente — rodar de novo não encaminha duas vezes", async () => {
    const ticket = await novoChamado();
    await triageTicket(ticket.id, TRIAGEM);
    passarTempo(20 * 24);

    const primeira = await varrer();
    const segunda = await varrer();

    expect(primeira.escalated).toBe(1);
    expect(segunda.escalated).toBe(0);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const tokens = await prisma.ticketApprovalToken.count({
      where: { ticketId: ticket.id, approverOrder: 2 },
    });
    expect(tokens).toBe(1);
  });

  it("falha de SMTP não deixa o chamado sem ninguém para decidir", async () => {
    // O caso perigoso: se o link do principal fosse superado e o e-mail do
    // secundário não saísse, o chamado ficaria sem NENHUM link válido e sem
    // ninguém sabendo.
    const ticket = await novoChamado();
    await triageTicket(ticket.id, TRIAGEM);
    const principal = await prisma.ticketApprovalToken.findFirstOrThrow({
      where: { ticketId: ticket.id, approverOrder: 1 },
    });
    passarTempo(20 * 24);
    vi.mocked(sendEmail).mockRejectedValueOnce(new Error("SMTP fora do ar"));

    const r = await varrer();
    expect(r.escalated).toBe(0);
    expect(r.emailFailed).toBe(1);

    const depois = await prisma.ticketApprovalToken.findUniqueOrThrow({
      where: { id: principal.id },
    });
    expect(depois.supersededAt).toBeNull(); // continua valendo

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.approvalEscalatedAt).toBeNull(); // o próximo ciclo tenta de novo

    const doSecundario = await prisma.ticketApprovalToken.count({
      where: { ticketId: ticket.id, approverOrder: 2 },
    });
    expect(doSecundario).toBe(0);
  });

  it("sem aprovador secundário, não encaminha — é escolha válida", async () => {
    await configurar({ secundario: null });
    const ticket = await novoChamado();
    await triageTicket(ticket.id, TRIAGEM);
    passarTempo(20 * 24);

    const r = await varrer();
    expect(r.escalated).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("chamado já respondido sai da fila de encaminhamento", async () => {
    const ticket = await novoChamado();
    const t = await triageTicket(ticket.id, TRIAGEM);
    await applyClientDecision({
      token: t.approvalToken!,
      decision: "APPROVED",
    });
    passarTempo(20 * 24);

    const r = await varrer();
    expect(r.escalated).toBe(0);
  });
});

describe("depois do encaminhamento", () => {
  it("o link antigo do principal deixa de decidir; o do secundário decide", async () => {
    // O ponto de superar o link do principal: dois links vivos para o mesmo
    // chamado seriam duas pessoas decidindo o mesmo gasto por caminhos
    // diferentes.
    const ticket = await novoChamado();
    const t = await triageTicket(ticket.id, TRIAGEM);
    const tokenPrincipal = t.approvalToken!;
    passarTempo(20 * 24);
    await varrer();

    const doPrincipal = await applyClientDecision({
      token: tokenPrincipal,
      decision: "APPROVED",
    });
    expect(doPrincipal.outcome).toBe("SUPERSEDED");

    // O token cru do secundário só existe no e-mail enviado.
    const html = vi.mocked(sendEmail).mock.calls[0][0].html as string;
    const tokenSecundario = /aprovacao\?t=([a-f0-9]{64})/.exec(html)?.[1];
    expect(tokenSecundario).toBeTruthy();

    const doSecundario = await applyClientDecision({
      token: tokenSecundario!,
      decision: "APPROVED",
    });
    expect(doSecundario.outcome).toBe("APPLIED");

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("APPROVED");
    // O histórico distingue quem decidiu: o secundário, não o principal.
    expect(row.decidedByApproverEmail).toBe(SECUNDARIO);
  });
});

describe("o encaminhamento avisa a equipe no sino", () => {
  const userIds: string[] = [];

  async function membro(role: string, spaces: string[] = []) {
    const u = await prisma.user.create({
      data: {
        email: `${randomUUID()}@exemplo.test`,
        password: "x",
        name: "Equipe",
        role,
        spaces,
      },
    });
    userIds.push(u.id);
    await prisma.tenantMembership.create({
      data: { tenantId: TENANT_ID, userId: u.id, role: "admin", active: true },
    });
    return u.id;
  }

  beforeEach(async () => {
    await prisma.tenant.upsert({
      where: { id: TENANT_ID },
      create: { id: TENANT_ID, slug: TENANT_ID, name: TENANT_ID },
      update: {},
    });
  });

  afterEach(async () => {
    await prisma.notification.deleteMany({
      where: { entityType: "ticket", entityId: { in: createdTicketIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds.splice(0) } } });
  });

  const daOS = async (ticketId: string) =>
    (
      await prisma.notification.findMany({
        where: { entityType: "ticket", entityId: ticketId },
      })
    ).filter((n) => userIds.includes(n.userId));

  it("cada membro recebe UMA notificação de encaminhamento, mesmo rodando de novo", async () => {
    const a = await membro("admin");
    const b = await membro("colaborador", [SPACE]);
    const ticket = await novoChamado();
    await triageTicket(ticket.id, TRIAGEM);
    passarTempo(20 * 24);

    await varrer();
    await varrer(); // idempotente: nada muda

    const notifs = await daOS(ticket.id);
    expect(notifs.map((n) => n.userId).sort()).toEqual([a, b].sort());
    expect(notifs.every((n) => n.type === "ticket.approval_escalated")).toBe(
      true,
    );
    expect(notifs[0].title).toMatch(/encaminhada/i);
  });

  it("falha de SMTP NÃO avisa: o encaminhamento foi desfeito, então não aconteceu", async () => {
    // Uma notificação "encaminhado ao segundo aprovador" sobre algo que foi
    // desfeito diria à equipe uma coisa que não é verdade.
    await membro("admin");
    const ticket = await novoChamado();
    await triageTicket(ticket.id, TRIAGEM);
    passarTempo(20 * 24);
    vi.mocked(sendEmail).mockResolvedValueOnce({
      success: false,
      error: "ETIMEDOUT",
    } as never);

    await varrer();

    expect(await daOS(ticket.id)).toHaveLength(0);
  });

  it("o token do secundário só existe no e-mail: nem notificação nem trilha o contêm", async () => {
    await membro("admin");
    const ticket = await novoChamado();
    const t = await triageTicket(ticket.id, TRIAGEM);
    const tokenPrincipal = t.approvalToken as string;
    passarTempo(20 * 24);

    await varrer();

    const html = String(vi.mocked(sendEmail).mock.calls[0][0].html);
    const tokenSecundario = /aprovacao\?t=([a-f0-9]{64})/.exec(html)?.[1];
    expect(tokenSecundario).toBeTruthy();

    const linhas = [
      ...(await daOS(ticket.id)),
      ...(await prisma.commercialFlowEvent.findMany({
        where: { ticketId: ticket.id },
      })),
    ];
    expect(linhas.length).toBeGreaterThan(0);
    for (const linha of linhas) {
      const tudo = JSON.stringify(linha);
      expect(tudo).not.toContain(tokenPrincipal);
      expect(tudo).not.toContain(tokenSecundario as string);
      expect(tudo).not.toContain(SECUNDARIO);
      expect(tudo).not.toContain(PRINCIPAL);
    }
  });
});
