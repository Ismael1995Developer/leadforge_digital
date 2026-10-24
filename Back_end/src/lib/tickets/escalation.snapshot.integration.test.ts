/**
 * O prazo e o 2º aprovador CONGELADOS na emissão, contra o Postgres real.
 *
 * O defeito (auditoria F4): o escalonamento lia a configuração ao vivo. Mudar o
 * prazo, trocar ou remover o secundário afetava pedidos JÁ emitidos — adiava ou
 * cancelava o encaminhamento de quem já estava esperando. Esta suíte prova que
 * agora o pedido carrega os próprios termos e que a configuração de hoje não
 * tem voz sobre ele.
 *
 * O tempo passa pelo `now` da varredura, nunca mexendo no banco: alterar o
 * vencimento gravado para "simular espera" adulteraria justamente a coluna cuja
 * imutabilidade é o assunto.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/escalation.snapshot.integration
 */

import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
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
import { SOURCE_ROOTS } from "../../../../test/source-roots";
import { approvalDeadline } from "./approval-deadline";
import { supersedeOpenApprovalTokens } from "./approval";
import { runTicketApprovalEscalationSweep } from "./escalation";
import { executionBlockReason } from "./triage";
import type { PublicTicketInput } from "./validation";

const SPACE = "myfamily";
const TENANT_ID = "leadforge";
const PRINCIPAL = "principal@cliente.test";
const SEC_B = "secundario-b@cliente.test";
const SEC_C = "secundario-c@cliente.test";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));

const ticketIds: string[] = [];
const taskIds: string[] = [];

/** 60 min × R$150 = R$150 — dentro do limite de R$2.000. */
const TRIAGEM = {
  priority: "HIGH" as const,
  technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
  estimatedMinutes: 60,
  billable: true,
};
/** 900 min × R$150 = R$2.250 — ACIMA do limite. */
const TRIAGEM_ACIMA = { ...TRIAGEM, estimatedMinutes: 900 };

interface Cfg {
  principal: string | null;
  secundario: string | null;
  exigir: boolean;
  horas: number;
  horasUteis: boolean;
  dias: number[];
  inicio: string;
  fim: string;
}
const CFG_PADRAO: Cfg = {
  principal: PRINCIPAL,
  secundario: SEC_B,
  exigir: true,
  horas: 48,
  horasUteis: true,
  dias: [1, 2, 3, 4, 5],
  inicio: "08:00",
  fim: "18:00",
};

/** Grava a configuração do espaço. Cada chamada é uma "mudança nas Configurações". */
async function configurar(over: Partial<Cfg> = {}) {
  const c = { ...CFG_PADRAO, ...over };
  const data = {
    primaryEmail: c.principal,
    secondaryEmail: c.secundario,
    requireExternalApproval: c.exigir,
    responseDeadlineHours: c.horas,
    countBusinessHoursOnly: c.horasUteis,
    businessDays: c.dias,
    businessStart: c.inicio,
    businessEnd: c.fim,
    timezone: "America/Sao_Paulo",
  };
  await prisma.ticketApproverConfig.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    create: { tenantId: TENANT_ID, space: SPACE, ...data },
    update: data,
  });
}

async function novoChamado() {
  const { ticket } = await createTicket({
    space: SPACE,
    type: "suporte",
    subject: `Chamado snapshot ${randomUUID()}`,
    requesterName: "Solicitante Teste",
    requesterEmail: `snap-${randomUUID()}@example.com`,
    priority: "MEDIUM",
    consent: true,
  } as PublicTicketInput);
  ticketIds.push(ticket.id);
  if (ticket.taskId) taskIds.push(ticket.taskId);
  return ticket;
}

/** Emite um pedido de aprovação com a configuração ATUAL e devolve tudo. */
async function emitir(triagem = TRIAGEM) {
  const ticket = await novoChamado();
  const r = await triageTicket(ticket.id, triagem);
  const token = await tokenDe(ticket.id, 1);
  return { ticket, r, token };
}

const tokenDe = (ticketId: string, ordem: number) =>
  prisma.ticketApprovalToken.findFirstOrThrow({
    where: { ticketId, approverOrder: ordem },
  });

const minutos = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);
const enviados = () => vi.mocked(sendEmail).mock.calls.map((c) => c[0]);

const SNAPSHOT_COLS = [
  "escalationSnapshotAt",
  "snapshotResponseHours",
  "snapshotBusinessHoursOnly",
  "snapshotSecondaryEmail",
  "escalationDueAt",
] as const;
const colunasDoSnapshot = (t: Record<string, unknown>) =>
  JSON.stringify(SNAPSHOT_COLS.map((c) => t[c]));

beforeEach(async () => {
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true });
  await prisma.tenant.upsert({
    where: { id: TENANT_ID },
    create: { id: TENANT_ID, slug: TENANT_ID, name: TENANT_ID },
    update: {},
  });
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
    billableCentsPerHour: 15000,
    effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
    space: SPACE,
  });
  await configurar();
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  if (t.length) {
    await prisma.ticketApprovalToken.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.notification.deleteMany({
      where: { entityType: "ticket", entityId: { in: t } },
    });
  }
  if (k.length) {
    await prisma.taskActiveSession.deleteMany({ where: { taskId: { in: k } } });
    await prisma.task.deleteMany({ where: { id: { in: k } } });
  }
  if (t.length) await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  await prisma.ticketApproverConfig.deleteMany({
    where: { tenantId: TENANT_ID, space: SPACE },
  });
  await prisma.billableRate.deleteMany({
    where: { tenantId: TENANT_ID, space: SPACE, scope: "SPACE" },
  });
});

describe("o snapshot é gravado na emissão", () => {
  it("prazo, regime, 2º aprovador e vencimento — todos da configuração DAQUELE momento", async () => {
    await configurar({ horas: 24, secundario: "Secundario-B@Cliente.test" });
    const { ticket, token } = await emitir();
    const triado = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });

    expect(token.escalationSnapshotAt?.toISOString()).toBe(
      triado.triagedAt?.toISOString(),
    );
    expect(token.snapshotResponseHours).toBe(24);
    expect(token.snapshotBusinessHoursOnly).toBe(true);
    expect(token.snapshotSecondaryEmail).toBe("secundario-b@cliente.test");
    // O vencimento é o cálculo em horas úteis do espaço, feito UMA vez.
    const esperado = approvalDeadline(triado.triagedAt as Date, 24, {
      businessDays: [1, 2, 3, 4, 5],
      businessStart: "08:00",
      businessEnd: "18:00",
      timezone: "America/Sao_Paulo",
      countBusinessHoursOnly: true,
    });
    expect(token.escalationDueAt?.toISOString()).toBe(esperado.toISOString());
  });

  it("em horas corridas, o vencimento é soma direta", async () => {
    await configurar({ horas: 10, horasUteis: false });
    const { ticket, token } = await emitir();
    const triado = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });

    expect(token.snapshotBusinessHoursOnly).toBe(false);
    expect(token.escalationDueAt?.getTime()).toBe(
      (triado.triagedAt as Date).getTime() + 10 * 3_600_000,
    );
  });

  it("sem 2º aprovador: o snapshot EXISTE (não é legado), sem vencimento", async () => {
    await configurar({ secundario: null });
    const { token } = await emitir();

    expect(token.escalationSnapshotAt).not.toBeNull();
    expect(token.snapshotSecondaryEmail).toBeNull();
    expect(token.escalationDueAt).toBeNull();
    expect(token.snapshotResponseHours).toBe(48);
  });

  it("o token do SECUNDÁRIO não leva snapshot — ele não escala de novo", async () => {
    const { ticket, token } = await emitir();
    await runTicketApprovalEscalationSweep({
      now: minutos(token.escalationDueAt as Date, 1),
    });

    const secundario = await tokenDe(ticket.id, 2);
    expect(secundario.approverEmail).toBe(SEC_B);
    expect(colunasDoSnapshot(secundario)).toBe(
      JSON.stringify([null, null, null, null, null]),
    );
  });

  it("sem aprovador cadastrado (caminho legado): sem principal, sem snapshot, e nada a escalar", async () => {
    await prisma.ticketApproverConfig.deleteMany({
      where: { tenantId: TENANT_ID, space: SPACE },
    });
    const ticket = await novoChamado();
    await triageTicket(ticket.id, TRIAGEM_ACIMA);

    const t = await prisma.ticketApprovalToken.findFirstOrThrow({
      where: { ticketId: ticket.id },
    });
    expect(t.approverOrder).toBeNull();
    expect(t.escalationSnapshotAt).toBeNull();

    const r = await runTicketApprovalEscalationSweep({
      now: new Date(Date.now() + 90 * 24 * 3_600_000),
    });
    expect(r.escalated).toBe(0);
    // Este NÃO é um "legado sem snapshot": nunca foi de um principal.
    expect(r.legacyWithoutSnapshot).toBe(0);
  });

  it("triagem sem aprovação não emite token, logo não há snapshot", async () => {
    const ticket = await novoChamado();
    await triageTicket(ticket.id, { ...TRIAGEM, billable: false });
    expect(
      await prisma.ticketApprovalToken.count({
        where: { ticketId: ticket.id },
      }),
    ).toBe(0);
  });
});

describe("mudar as Configurações afeta SÓ os pedidos futuros", () => {
  it("AUMENTAR o prazo depois da emissão não adia o pedido que já esperava", async () => {
    // O cenário da auditoria: prazo de 48h, e alguém muda para 720h.
    const { ticket, token } = await emitir();
    await configurar({ horas: 720 });

    const r = await runTicketApprovalEscalationSweep({
      now: minutos(token.escalationDueAt as Date, 1),
    });

    expect(r.escalated).toBe(1);
    expect(enviados()).toHaveLength(1);
    expect((await tokenDe(ticket.id, 2)).approverEmail).toBe(SEC_B);
  });

  it("DIMINUIR o prazo depois da emissão não antecipa o pedido — o combinado era outro", async () => {
    const { token } = await emitir();
    await configurar({ horas: 1, horasUteis: false });

    // Muito depois do NOVO prazo (1h), mas antes do vencimento congelado.
    const r = await runTicketApprovalEscalationSweep({
      now: minutos(token.escalationDueAt as Date, -60),
    });

    expect(r.escalated).toBe(0);
    expect(enviados()).toHaveLength(0);
  });

  it("mudar o expediente e o regime de contagem não reagenda o vencimento", async () => {
    const { ticket, token } = await emitir();
    const vencimento = token.escalationDueAt as Date;
    await configurar({
      dias: [0, 6],
      inicio: "00:00",
      fim: "01:00",
      horasUteis: false,
      horas: 1,
    });

    expect((await tokenDe(ticket.id, 1)).escalationDueAt?.toISOString()).toBe(
      vencimento.toISOString(),
    );
    expect(
      (await runTicketApprovalEscalationSweep({ now: minutos(vencimento, -1) }))
        .escalated,
    ).toBe(0);
    expect(
      (await runTicketApprovalEscalationSweep({ now: minutos(vencimento, 1) }))
        .escalated,
    ).toBe(1);
  });

  it("a mudança vale para o PRÓXIMO pedido, que é emitido com os termos novos", async () => {
    const antigo = await emitir();
    await configurar({ horas: 720, secundario: SEC_C });
    const novo = await emitir();

    expect(antigo.token.snapshotResponseHours).toBe(48);
    expect(antigo.token.snapshotSecondaryEmail).toBe(SEC_B);
    expect(novo.token.snapshotResponseHours).toBe(720);
    expect(novo.token.snapshotSecondaryEmail).toBe(SEC_C);
    expect(novo.token.escalationDueAt!.getTime()).toBeGreaterThan(
      antigo.token.escalationDueAt!.getTime(),
    );
  });

  it("a configuração pode até ser APAGADA: o pedido pendente escala pelo snapshot", async () => {
    // Com o código antigo, sem a linha de configuração o pedido era ignorado.
    const { token } = await emitir();
    await prisma.ticketApproverConfig.deleteMany({
      where: { tenantId: TENANT_ID, space: SPACE },
    });

    const r = await runTicketApprovalEscalationSweep({
      now: minutos(token.escalationDueAt as Date, 1),
    });

    expect(r.escalated).toBe(1);
  });
});

describe("substituir e remover o 2º aprovador", () => {
  it("SUBSTITUIR (B → C): o pedido já emitido continua indo para B; o novo, para C", async () => {
    const velho = await emitir();
    await configurar({ secundario: SEC_C });
    const novo = await emitir();

    await runTicketApprovalEscalationSweep({
      now: minutos(novo.token.escalationDueAt as Date, 1),
    });

    const destinos = enviados().map((e) => e.to);
    expect(destinos).toContain(SEC_B);
    expect(destinos).toContain(SEC_C);
    expect((await tokenDe(velho.ticket.id, 2)).approverEmail).toBe(SEC_B);
    expect((await tokenDe(novo.ticket.id, 2)).approverEmail).toBe(SEC_C);
  });

  it("REMOVER: o pedido já emitido AINDA é encaminhado; o emitido depois nunca é", async () => {
    const comSecundario = await emitir();
    await configurar({ secundario: null });
    const semSecundario = await emitir();

    const r = await runTicketApprovalEscalationSweep({
      now: new Date(Date.now() + 365 * 24 * 3_600_000),
    });

    expect(r.escalated).toBe(1);
    expect(enviados()).toHaveLength(1);
    expect(enviados()[0].to).toBe(SEC_B);
    expect(
      await prisma.ticketApprovalToken.count({
        where: { ticketId: comSecundario.ticket.id, approverOrder: 2 },
      }),
    ).toBe(1);
    expect(
      await prisma.ticketApprovalToken.count({
        where: { ticketId: semSecundario.ticket.id, approverOrder: 2 },
      }),
    ).toBe(0);
  });

  it("ACRESCENTAR um secundário depois NÃO ativa o encaminhamento de um pedido que nasceu sem", async () => {
    await configurar({ secundario: null });
    const { ticket } = await emitir();
    await configurar({ secundario: SEC_C });

    const r = await runTicketApprovalEscalationSweep({
      now: new Date(Date.now() + 365 * 24 * 3_600_000),
    });

    expect(r.escalated).toBe(0);
    expect(enviados()).toHaveLength(0);
    expect(
      await prisma.ticketApprovalToken.count({
        where: { ticketId: ticket.id, approverOrder: 2 },
      }),
    ).toBe(0);
  });

  it("trocar o PRINCIPAL não muda para quem o pedido já emitido foi", async () => {
    const { ticket } = await emitir();
    await configurar({ principal: "novo-principal@cliente.test" });

    expect((await tokenDe(ticket.id, 1)).approverEmail).toBe(PRINCIPAL);
  });
});

describe("pedido ANTERIOR ao snapshot (legado) — explícito e seguro", () => {
  /** Uma linha como as de antes desta coluna existir: principal, mas sem snapshot. */
  async function pedidoLegado() {
    const ticket = await novoChamado();
    const r = await triageTicket(ticket.id, TRIAGEM);
    // Desfaz o snapshot para reproduzir uma linha emitida antes da migration.
    await prisma.ticketApprovalToken.updateMany({
      where: { ticketId: ticket.id },
      data: {
        escalationSnapshotAt: null,
        snapshotResponseHours: null,
        snapshotBusinessHoursOnly: null,
        snapshotSecondaryEmail: null,
        escalationDueAt: null,
      },
    });
    return { ticket, token: r.approvalToken as string };
  }

  it("NÃO é escalado — nem com prazo minúsculo na configuração e o relógio muito à frente", async () => {
    // Calcular pela configuração de hoje inventaria um valor histórico.
    const { ticket } = await pedidoLegado();
    await configurar({ horas: 1, horasUteis: false, secundario: SEC_C });

    const r = await runTicketApprovalEscalationSweep({
      now: new Date(Date.now() + 365 * 24 * 3_600_000),
    });

    expect(r.escalated).toBe(0);
    expect(enviados()).toHaveLength(0);
    expect(
      await prisma.ticketApprovalToken.count({
        where: { ticketId: ticket.id, approverOrder: 2 },
      }),
    ).toBe(0);
  });

  it("é CONTADO no resultado, para não existir em silêncio", async () => {
    await pedidoLegado();
    await pedidoLegado();

    const r = await runTicketApprovalEscalationSweep({ now: new Date() });

    expect(r.legacyWithoutSnapshot).toBeGreaterThanOrEqual(2);
  });

  it("não é migrado em silêncio: as colunas continuam nulas depois da varredura", async () => {
    const { ticket } = await pedidoLegado();
    await runTicketApprovalEscalationSweep({
      now: new Date(Date.now() + 365 * 24 * 3_600_000),
    });

    expect(colunasDoSnapshot(await tokenDe(ticket.id, 1))).toBe(
      JSON.stringify([null, null, null, null, null]),
    );
  });

  it("segue com o principal, que ainda pode decidir normalmente", async () => {
    const { ticket, token } = await pedidoLegado();

    const r = await applyClientDecision({ token, decision: "APPROVED" });

    expect(r.outcome).toBe("APPLIED");
    expect(
      (await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } }))
        .triageState,
    ).toBe("APPROVED");
  });

  it("quando o pedido é decidido, deixa de contar como legado pendente", async () => {
    const { token } = await pedidoLegado();
    const antes = (await runTicketApprovalEscalationSweep({ now: new Date() }))
      .legacyWithoutSnapshot;

    await applyClientDecision({
      token,
      decision: "REJECTED",
      reason: "Sem orçamento agora.",
    });

    const depois = (await runTicketApprovalEscalationSweep({ now: new Date() }))
      .legacyWithoutSnapshot;
    expect(depois).toBe(antes - 1);
  });
});

describe("concorrência", () => {
  it("dois ciclos SIMULTÂNEOS: um só e-mail, um só token do secundário", async () => {
    const { ticket, token } = await emitir();
    vi.mocked(sendEmail).mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 80));
      return { success: true };
    });
    const now = minutos(token.escalationDueAt as Date, 1);

    const [a, b] = await Promise.all([
      runTicketApprovalEscalationSweep({ now }),
      runTicketApprovalEscalationSweep({ now }),
    ]);

    expect(a.escalated + b.escalated).toBe(1);
    expect(enviados()).toHaveLength(1);
    expect(
      await prisma.ticketApprovalToken.count({
        where: { ticketId: ticket.id, approverOrder: 2 },
      }),
    ).toBe(1);
  });

  it("cinco ciclos simultâneos continuam sendo um único encaminhamento", async () => {
    const { ticket, token } = await emitir();
    const now = minutos(token.escalationDueAt as Date, 1);

    const rs = await Promise.all(
      Array.from({ length: 5 }, () =>
        runTicketApprovalEscalationSweep({ now }),
      ),
    );

    expect(rs.reduce((n, r) => n + r.escalated, 0)).toBe(1);
    expect(enviados()).toHaveLength(1);
    expect(
      await prisma.ticketApprovalToken.count({
        where: { ticketId: ticket.id, approverOrder: 2 },
      }),
    ).toBe(1);
  });

  it("ciclo x decisão do principal no mesmo instante: NUNCA aprovado E encaminhado", async () => {
    for (let i = 0; i < 4; i++) {
      vi.mocked(sendEmail).mockClear();
      const { ticket, r, token } = await emitir();
      const now = minutos(token.escalationDueAt as Date, 1);

      const [decisao] = await Promise.all([
        applyClientDecision({
          token: r.approvalToken as string,
          decision: "APPROVED",
        }),
        runTicketApprovalEscalationSweep({ now }),
      ]);

      const t = await prisma.ticket.findUniqueOrThrow({
        where: { id: ticket.id },
      });
      const secundarios = await prisma.ticketApprovalToken.count({
        where: { ticketId: ticket.id, approverOrder: 2 },
      });

      if (decisao.outcome === "APPLIED") {
        // O principal venceu: aprovado, e o secundário não recebeu nada.
        expect(t.triageState).toBe("APPROVED");
        expect(secundarios).toBe(0);
        expect(enviados()).toHaveLength(0);
      } else {
        // O ciclo venceu: o link do principal foi superado, o pedido segue
        // pendente e o secundário foi avisado.
        expect(decisao.outcome).toBe("SUPERSEDED");
        expect(t.triageState).toBe("AWAITING_CLIENT_APPROVAL");
        expect(secundarios).toBe(1);
        expect(enviados()).toHaveLength(1);
      }
      void token;
    }
  });

  it("salvar a configuração durante a triagem: o snapshot é de UMA versão, nunca uma mistura", async () => {
    // Duas versões distintas em TUDO. Se a leitura fosse fatiada, o snapshot
    // poderia sair com o prazo de uma e o secundário da outra.
    const V1 = { horas: 10, secundario: SEC_B, horasUteis: false };
    const V2 = { horas: 720, secundario: SEC_C, horasUteis: true };
    for (let i = 0; i < 5; i++) {
      await configurar(V1);
      const ticket = await novoChamado();

      await Promise.all([triageTicket(ticket.id, TRIAGEM), configurar(V2)]);

      const t = await tokenDe(ticket.id, 1);
      const par = [
        t.snapshotResponseHours,
        t.snapshotSecondaryEmail,
        t.snapshotBusinessHoursOnly,
      ];
      expect([
        JSON.stringify([10, SEC_B, false]),
        JSON.stringify([720, SEC_C, true]),
      ]).toContain(JSON.stringify(par));
    }
  });

  it("muitos pedidos ainda NÃO vencidos e mais antigos não escondem os vencidos", async () => {
    // O código antigo filtrava o vencimento em memória DEPOIS de um `take`: os
    // N mais antigos ainda não vencidos ocupavam o lote e a varredura ficava
    // cega justamente quando havia mais o que encaminhar.
    await configurar({ horas: 720 });
    const naoVencidos = [await emitir(), await emitir(), await emitir()];
    await configurar({ horas: 1, horasUteis: false });
    const vencido = await emitir();
    const now = minutos(vencido.token.escalationDueAt as Date, 1);
    // Os três primeiros continuam longe do vencimento em `now`.
    for (const n of naoVencidos) {
      expect((n.token.escalationDueAt as Date).getTime()).toBeGreaterThan(
        now.getTime(),
      );
    }

    const r = await runTicketApprovalEscalationSweep({ now, batchLimit: 2 });

    expect(r.escalated).toBe(1);
    expect(
      await prisma.ticketApprovalToken.count({
        where: { ticketId: vencido.ticket.id, approverOrder: 2 },
      }),
    ).toBe(1);
  });
});

describe("autorizações financeiras", () => {
  it("aprovação DESATIVADA, acima do limite: o pedido tem snapshot e escala — sem se dissolver", async () => {
    await configurar({ exigir: false });
    const { ticket, token } = await emitir(TRIAGEM_ACIMA);
    expect(token.escalationSnapshotAt).not.toBeNull();

    // A configuração muda de tudo — inclusive some com o secundário.
    await configurar({ exigir: true, secundario: null, horas: 720 });
    const r = await runTicketApprovalEscalationSweep({
      now: minutos(token.escalationDueAt as Date, 1),
    });

    expect(r.escalated).toBe(1);
    const t = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    // Encaminhar NÃO autoriza: o chamado segue esperando aval.
    expect(t.triageState).toBe("AWAITING_CLIENT_APPROVAL");
    expect(t.requiresClientApproval).toBe(true);
    expect(t.approvalModeAtTriage).toBe("DISABLED");
    expect(
      executionBlockReason({
        triageState: t.triageState,
        billingKind: t.billingKind,
        deferredUntil: t.deferredUntil,
      }),
    ).toMatch(/aguarda a aprova/i);
  });

  it("a exposição continua contando no limite depois do encaminhamento", async () => {
    const { ticket, token } = await emitir(TRIAGEM_ACIMA);
    const antes = await openTicketExposureCents(prisma, SPACE);
    expect(antes).toBeGreaterThanOrEqual(225000);

    await runTicketApprovalEscalationSweep({
      now: minutos(token.escalationDueAt as Date, 1),
    });

    expect(await openTicketExposureCents(prisma, SPACE)).toBe(antes);
    void ticket;
  });

  it("encaminhar não altera o estado comercial do chamado em nada", async () => {
    const { ticket, token } = await emitir();
    const antes = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });

    await runTicketApprovalEscalationSweep({
      now: minutos(token.escalationDueAt as Date, 1),
    });

    const depois = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    for (const campo of [
      "triageState",
      "requiresClientApproval",
      "approvalModeAtTriage",
      "billingKind",
      "estimatedAmountCents",
      "exposureAtTriageCents",
      "clientDecisionAt",
    ] as const) {
      expect(depois[campo], campo).toEqual(antes[campo]);
    }
    expect(depois.approvalEscalatedAt).not.toBeNull();
  });

  it("REQUIRED → DISABLED com o pedido pendente NÃO o libera", async () => {
    const { ticket, token } = await emitir();
    await configurar({ exigir: false });

    await runTicketApprovalEscalationSweep({
      now: minutos(token.escalationDueAt as Date, 1),
    });

    const t = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(t.triageState).toBe("AWAITING_CLIENT_APPROVAL");
    expect(t.requiresClientApproval).toBe(true);
    expect(t.approvalModeAtTriage).toBe("REQUIRED");
  });

  it("chamado sem cobrança não gera pedido: nada a encaminhar", async () => {
    const ticket = await novoChamado();
    await triageTicket(ticket.id, { ...TRIAGEM_ACIMA, billable: false });

    const r = await runTicketApprovalEscalationSweep({
      now: new Date(Date.now() + 365 * 24 * 3_600_000),
    });

    expect(r.escalated).toBe(0);
    expect(
      await prisma.ticketApprovalToken.count({
        where: { ticketId: ticket.id },
      }),
    ).toBe(0);
  });
});

describe("imutabilidade", () => {
  it("nenhuma operação sobre o pedido toca as colunas do snapshot", async () => {
    const { ticket, r, token } = await emitir();
    const original = colunasDoSnapshot(token);

    // Superar (o que o vínculo com projeto faz)…
    await prisma.$transaction((tx) =>
      supersedeOpenApprovalTokens(tx, {
        ticketId: ticket.id,
        reason: "PROJECT_LINK_NON_BILLABLE",
      }),
    );
    expect(colunasDoSnapshot(await tokenDe(ticket.id, 1))).toBe(original);

    // …e consumir (uma decisão sobre um link superado é recusada, mas o
    // consumo do link não pode reescrever nada).
    await applyClientDecision({
      token: r.approvalToken as string,
      decision: "APPROVED",
    });
    expect(colunasDoSnapshot(await tokenDe(ticket.id, 1))).toBe(original);
  });

  it("o encaminhamento não reescreve o snapshot do principal", async () => {
    const { ticket, token } = await emitir();
    const original = colunasDoSnapshot(token);

    await runTicketApprovalEscalationSweep({
      now: minutos(token.escalationDueAt as Date, 1),
    });

    expect(colunasDoSnapshot(await tokenDe(ticket.id, 1))).toBe(original);
  });

  it("decidir não reescreve o snapshot", async () => {
    const { ticket, r, token } = await emitir();
    const original = colunasDoSnapshot(token);

    await applyClientDecision({
      token: r.approvalToken as string,
      decision: "APPROVED",
    });

    expect(colunasDoSnapshot(await tokenDe(ticket.id, 1))).toBe(original);
  });

  it("CÓDIGO: nenhum `update` de TicketApprovalToken no projeto escreve as colunas do snapshot", async () => {
    // Não há trigger de banco (o projeto não usa nenhum); a imutabilidade
    // depende de um único ponto de escrita. Este teste é o que a torna
    // verificável: se alguém acrescentar um `update` que toque o snapshot,
    // falha aqui.
    const raiz = process.cwd();
    const arquivos: string[] = [];
    async function coletar(dir: string) {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) await coletar(p);
        else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name))
          arquivos.push(p);
      }
    }
    for (const r of SOURCE_ROOTS) await coletar(path.join(raiz, r));

    const alteracoes =
      /ticketApprovalToken\s*\.\s*(update|updateMany|upsert)\s*\(/g;
    const proibidas = new RegExp(SNAPSHOT_COLS.join("|"));
    const achados: string[] = [];
    let escaneados = 0;
    for (const arq of arquivos) {
      const src = await fs.readFile(arq, "utf-8");
      for (const m of src.matchAll(alteracoes)) {
        escaneados++;
        const bloco = src.slice(m.index, m.index + 700);
        if (proibidas.test(bloco)) achados.push(path.relative(raiz, arq));
      }
    }

    expect(escaneados).toBeGreaterThan(0); // o scan achou os updates que existem
    expect(achados).toEqual([]);
  });
});

describe("simulação (dryRun) e orçamento de tempo", () => {
  it("dryRun diz o que seria encaminhado e NÃO toca em nada", async () => {
    const { ticket, token } = await emitir();
    const antes = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    const tokensAntes = await prisma.ticketApprovalToken.count({
      where: { ticketId: ticket.id },
    });

    const r = await runTicketApprovalEscalationSweep({
      now: minutos(token.escalationDueAt as Date, 1),
      dryRun: true,
    });

    expect(r.dryRun).toBe(true);
    expect(r.wouldEscalate).toBe(1);
    expect(r.ticketIds).toContain(ticket.id);
    expect(r.escalated).toBe(0);
    expect(enviados()).toHaveLength(0);
    expect(
      await prisma.ticketApprovalToken.count({
        where: { ticketId: ticket.id },
      }),
    ).toBe(tokensAntes);
    const depois = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(depois.approvalEscalatedAt).toBeNull();
    expect(depois.updatedAt.getTime()).toBe(antes.updatedAt.getTime());
    expect((await tokenDe(ticket.id, 1)).supersededAt).toBeNull();
  });

  it("dryRun antes do prazo não vê nada", async () => {
    const { token } = await emitir();
    const r = await runTicketApprovalEscalationSweep({
      now: minutos(token.escalationDueAt as Date, -1),
      dryRun: true,
    });
    expect(r.wouldEscalate).toBe(0);
    expect(r.ticketIds).toEqual([]);
  });

  it("depois do dryRun, a execução de verdade encaminha — a simulação não gastou nada", async () => {
    const { ticket, token } = await emitir();
    const now = minutos(token.escalationDueAt as Date, 1);
    await runTicketApprovalEscalationSweep({ now, dryRun: true });

    const r = await runTicketApprovalEscalationSweep({ now });

    expect(r.escalated).toBe(1);
    expect(
      await prisma.ticketApprovalToken.count({
        where: { ticketId: ticket.id, approverOrder: 2 },
      }),
    ).toBe(1);
  });

  it("orçamento esgotado: para, avisa `partial` e o resto fica para o próximo ciclo", async () => {
    const { ticket, token } = await emitir();
    const now = minutos(token.escalationDueAt as Date, 1);

    const parcial = await runTicketApprovalEscalationSweep({
      now,
      budgetMs: 0,
    });
    expect(parcial.partial).toBe(true);
    expect(parcial.escalated).toBe(0);
    expect(enviados()).toHaveLength(0);

    // Nada foi perdido: o próximo ciclo pega.
    const seguinte = await runTicketApprovalEscalationSweep({ now });
    expect(seguinte.partial).toBe(false);
    expect(seguinte.escalated).toBe(1);
    expect(
      await prisma.ticketApprovalToken.count({
        where: { ticketId: ticket.id, approverOrder: 2 },
      }),
    ).toBe(1);
  });

  it("falha de SMTP: nada persiste e o próximo ciclo tenta de novo", async () => {
    const { ticket, token } = await emitir();
    const now = minutos(token.escalationDueAt as Date, 1);
    vi.mocked(sendEmail).mockResolvedValueOnce({
      success: false,
      error: "ETIMEDOUT",
    });

    const falhou = await runTicketApprovalEscalationSweep({ now });
    expect(falhou.emailFailed).toBe(1);
    expect((await tokenDe(ticket.id, 1)).supersededAt).toBeNull();

    const ok = await runTicketApprovalEscalationSweep({ now });
    expect(ok.escalated).toBe(1);
  });
});
