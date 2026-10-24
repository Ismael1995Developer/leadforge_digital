/**
 * POST /api/chamados/aprovacao — a decisão do aprovador, contra Postgres real.
 *
 * Rota PÚBLICA: o token do e-mail é a credencial. Só o SMTP e a sessão são
 * simulados; token, repositório, notificações e banco são os de verdade.
 *
 * O que se prova aqui:
 *
 * - as três respostas gravam o que devem (motivo, data) e a equipe é avisada
 *   no sino — uma vez por ocorrência;
 * - motivo/data faltando é 400 e NÃO gasta o link;
 * - responder de novo é 409 e não notifica nem envia nada;
 * - o token NUNCA aparece em notificação nem na trilha;
 * - falha em qualquer aviso (sino, e-mail) não desfaz a decisão.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- chamados/aprovacao/route.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
vi.mock("@backend/lib/email", () => ({
  getEmailConfig: vi.fn(() => ({ from: { address: "noreply@example.com" } })),
  sendEmail: vi.fn(),
}));
// A rota importa `sendEmail` de `@backend/lib/email` (acima) para o e-mail de
// decisão, mas o aviso QUEUE_ENTERED (2C, etapa 7, `deliverQueueEnteredEmail`)
// importa de `@backend/lib/email/sender` DIRETO — o mesmo padrão de
// `opening-email.ts`. Sem este segundo mock, a trava de SMTP barraria o
// teste de propósito.
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});
vi.mock("@backend/lib/notificacoes/repository", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@backend/lib/notificacoes/repository")
    >();
  return {
    ...actual,
    createNotificationsIdempotent: vi.fn(actual.createNotificationsIdempotent),
  };
});
vi.mock("@backend/lib/observability/logger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/observability/logger")>();
  return { ...actual, logWarn: vi.fn().mockResolvedValue(undefined) };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import { sendEmail } from "@backend/lib/email";
import { sendEmail as sendQueueEmail } from "@backend/lib/email/sender";
import { createNotificationsIdempotent } from "@backend/lib/notificacoes/repository";
import { setBillableRate } from "@backend/lib/jornada/finance/repository";
import { createTicket, triageTicket } from "@backend/lib/tickets/repository";
import { peekApprovalToken } from "@backend/lib/tickets/approval";
import type { PublicTicketInput } from "@backend/lib/tickets/validation";
import { POST } from "./route";

const SPACE = "myfamily";
const TENANT = "leadforge";
const SOLICITANTE = "joana.solicitante@cliente.test";
const APROVADOR = "aprovador@cliente.test";

const ticketIds: string[] = [];
const taskIds: string[] = [];
const userIds: string[] = [];
let ipSeq = 10;

function post(body: unknown) {
  // IP diferente por chamada: o rate limit (10/min por IP) não é o assunto.
  ipSeq += 1;
  return POST(
    new NextRequest("http://localhost/api/chamados/aprovacao", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `203.0.113.${ipSeq}`,
      },
      body: JSON.stringify(body),
    }),
  );
}

/** Uma OS triada e esperando o aval do aprovador — devolve o token cru. */
async function osAguardandoAprovacao() {
  const { ticket } = await createTicket({
    space: SPACE,
    type: "suporte",
    subject: "Relatório não abre",
    requesterName: "Joana da Silva",
    requesterEmail: SOLICITANTE,
    priority: "MEDIUM",
    consent: true,
  } as PublicTicketInput);
  ticketIds.push(ticket.id);
  if (ticket.taskId) taskIds.push(ticket.taskId);
  const r = await triageTicket(ticket.id, {
    priority: "HIGH",
    technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
    estimatedMinutes: 60,
    billable: true,
  });
  expect(r.approvalToken).not.toBeNull();
  return { ticket, token: r.approvalToken as string };
}

async function equipe() {
  const criar = async (role: string, spaces: string[]) => {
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
      data: { tenantId: TENANT, userId: u.id, role: "admin", active: true },
    });
    return u.id;
  };
  return {
    a: await criar("admin", []),
    b: await criar("colaborador", [SPACE]),
  };
}

const notificacoes = async (ticketId: string) =>
  (
    await prisma.notification.findMany({
      where: { entityType: "ticket", entityId: ticketId },
    })
  ).filter((n) => userIds.includes(n.userId));

beforeEach(async () => {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true });
  vi.mocked(createNotificationsIdempotent).mockClear();
  await prisma.tenant.upsert({
    where: { id: TENANT },
    create: { id: TENANT, slug: TENANT, name: TENANT },
    update: {},
  });
  await prisma.pricingSettings.upsert({
    where: { tenantId_space: { tenantId: TENANT, space: SPACE } },
    create: {
      tenantId: TENANT,
      space: SPACE,
      ticketOpenExposureLimitCents: 200000,
    },
    update: { ticketOpenExposureLimitCents: 200000 },
  });
  await prisma.billableRate.deleteMany({
    where: { tenantId: TENANT, space: SPACE, scope: "SPACE" },
  });
  await setBillableRate({
    scope: "SPACE",
    billableCentsPerHour: 15000,
    effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
    space: SPACE,
  });
  // Aprovação EXIGIDA: todo chamado faturável cai no aprovador.
  await prisma.ticketApproverConfig.deleteMany({
    where: { tenantId: TENANT, space: SPACE },
  });
  await prisma.ticketApproverConfig.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      primaryEmail: APROVADOR,
      requireExternalApproval: true,
    },
  });
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  const u = userIds.splice(0);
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
  if (u.length) await prisma.user.deleteMany({ where: { id: { in: u } } });
  await prisma.ticketApproverConfig.deleteMany({
    where: { tenantId: TENANT, space: SPACE },
  });
  await prisma.billableRate.deleteMany({
    where: { tenantId: TENANT, space: SPACE, scope: "SPACE" },
  });
});

describe("as três respostas", () => {
  it("aprovar: grava, avisa a equipe no sino e o solicitante por e-mail", async () => {
    const e = await equipe();
    const { ticket, token } = await osAguardandoAprovacao();

    const res = await post({ token, decision: "APPROVED" });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, decision: "APPROVED" });
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("APPROVED");
    expect(row.decidedByApproverEmail).toBe(APROVADOR);

    const notifs = await notificacoes(ticket.id);
    expect(notifs.map((n) => n.userId).sort()).toEqual([e.a, e.b].sort());
    expect(notifs.every((n) => n.type === "ticket.client_approved")).toBe(true);
    expect(notifs[0].title).toMatch(/aprovado/i);

    // O solicitante recebe a resposta por e-mail.
    const para = vi.mocked(sendEmail).mock.calls.map((c) => c[0].to);
    expect(para).toContain(SOLICITANTE);
  });

  it("recusar com motivo: o motivo fica na OS e FORA da notificação", async () => {
    await equipe();
    const { ticket, token } = await osAguardandoAprovacao();

    const res = await post({
      token,
      decision: "REJECTED",
      reason: "Valor acima do orçamento deste mês.",
    });

    expect(res.status).toBe(200);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("REJECTED");
    expect(row.decisionReason).toBe("Valor acima do orçamento deste mês.");

    const notifs = await notificacoes(ticket.id);
    expect(notifs.length).toBeGreaterThan(0);
    for (const n of notifs) {
      expect(n.type).toBe("ticket.client_rejected");
      expect(JSON.stringify(n)).not.toContain("orçamento");
    }
    // O e-mail ao solicitante, sim, leva o motivo.
    const html = String(vi.mocked(sendEmail).mock.calls.at(-1)?.[0].html);
    expect(html).toContain("Valor acima do orçamento deste mês.");
  });

  it("adiar com data e motivo: a notificação diz até quando", async () => {
    await equipe();
    const { ticket, token } = await osAguardandoAprovacao();
    const dia = new Date(Date.now() + 20 * 24 * 3_600_000)
      .toISOString()
      .slice(0, 10);

    const res = await post({
      token,
      decision: "DEFERRED",
      reason: "Retomar no próximo trimestre.",
      deferredUntil: dia,
    });

    expect(res.status).toBe(200);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("DEFERRED");
    expect(row.deferredUntil).not.toBeNull();

    const notifs = await notificacoes(ticket.id);
    expect(notifs[0].type).toBe("ticket.client_deferred");
    expect(notifs[0].message).toMatch(/adiado até \d{2}\/\d{2}\/\d{4}/i);
  });

  /**
   * 2C, etapa 7 (seção 3.7): "adiado futuro → nada na decisão." A entrada
   * na fila É gravada (com a data futura — etapa 4), mas o aviso
   * `QUEUE_ENTERED` NÃO dispara agora — só quando a data chegar, pelo cron
   * da etapa 8. Esta rota nunca chama `deliverQueueEnteredEmail` para uma
   * entrada futura (`isImmediateQueueEntry` reprova).
   */
  it("adiar para o FUTURO: a entrada na fila é gravada, mas nenhum aviso QUEUE_ENTERED sai agora", async () => {
    await equipe();
    const { ticket, token } = await osAguardandoAprovacao();
    const dia = new Date(Date.now() + 20 * 24 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    vi.mocked(sendQueueEmail).mockClear();

    const res = await post({
      token,
      decision: "DEFERRED",
      reason: "Retomar no próximo trimestre.",
      deferredUntil: dia,
    });

    expect(res.status).toBe(200);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    // A entrada FOI gravada, com a data do adiamento — nunca no passado.
    expect(row.queueEnteredAt).not.toBeNull();
    expect(row.queueEnteredAt!.getTime()).toBeGreaterThan(Date.now());

    // Mas nenhum QUEUE_ENTERED foi disparado agora: nem `sendEmail` do
    // caminho de fila foi chamado, nem existe linha de entrega para o tipo.
    expect(sendQueueEmail).not.toHaveBeenCalled();
    const entregaFila = await prisma.ticketEmailDelivery.findUnique({
      where: {
        ticketId_kind: { ticketId: ticket.id, kind: "QUEUE_ENTERED" },
      },
    });
    expect(entregaFila).toBeNull();
  });
});

describe("dado faltando não gasta o link", () => {
  it("recusar SEM motivo: 400, link intacto, nenhuma notificação", async () => {
    await equipe();
    const { ticket, token } = await osAguardandoAprovacao();

    const res = await post({ token, decision: "REJECTED" });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/motivo/i);
    expect((await peekApprovalToken(token)).state).toBe("VALID");
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("AWAITING_CLIENT_APPROVAL");
    expect(await notificacoes(ticket.id)).toHaveLength(0);
  });

  it("adiar SEM data: 400, link intacto", async () => {
    await equipe();
    const { token } = await osAguardandoAprovacao();

    const res = await post({
      token,
      decision: "DEFERRED",
      reason: "Retomar no próximo trimestre.",
    });

    expect(res.status).toBe(400);
    expect((await peekApprovalToken(token)).state).toBe("VALID");
  });

  it("corpo sem token ou com decisão desconhecida: 400 genérico", async () => {
    expect((await post({ decision: "APPROVED" })).status).toBe(400);
    expect(
      (await post({ token: "x".repeat(64), decision: "TALVEZ" })).status,
    ).toBe(400);
  });
});

describe("responder de novo", () => {
  it("segunda resposta: 409, sem notificar nem enviar e-mail de novo", async () => {
    await equipe();
    const { ticket, token } = await osAguardandoAprovacao();
    await post({ token, decision: "APPROVED" });
    const notifsAntes = (await notificacoes(ticket.id)).length;
    const emailsAntes = vi.mocked(sendEmail).mock.calls.length;

    const res = await post({ token, decision: "APPROVED" });

    expect(res.status).toBe(409);
    expect((await notificacoes(ticket.id)).length).toBe(notifsAntes);
    expect(vi.mocked(sendEmail).mock.calls.length).toBe(emailsAntes);
  });

  it("duas respostas SIMULTÂNEAS: uma decide, a outra é 409 — e a equipe recebe UMA notificação", async () => {
    const e = await equipe();
    const { ticket, token } = await osAguardandoAprovacao();

    const [a, b] = await Promise.all([
      post({ token, decision: "APPROVED" }),
      post({ token, decision: "APPROVED" }),
    ]);

    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const notifs = await notificacoes(ticket.id);
    expect(notifs.map((n) => n.userId).sort()).toEqual([e.a, e.b].sort());
  });
});

describe("o token nunca aparece", () => {
  it("nem em notificação, nem na trilha, nem em e-mail interno", async () => {
    await equipe();
    const { ticket, token } = await osAguardandoAprovacao();
    await post({ token, decision: "APPROVED" });

    const notifs = await notificacoes(ticket.id);
    const trilha = await prisma.commercialFlowEvent.findMany({
      where: { ticketId: ticket.id },
    });
    expect(notifs.length).toBeGreaterThan(0);
    expect(trilha.length).toBeGreaterThan(0);

    for (const linha of [...notifs, ...trilha]) {
      const tudo = JSON.stringify(linha);
      expect(tudo).not.toContain(token);
      expect(tudo).not.toMatch(/[a-f0-9]{64}/);
      expect(tudo).not.toMatch(/aprovacao\?t=/i);
    }
    // O e-mail de resultado ao solicitante também não carrega o link.
    for (const [opts] of vi.mocked(sendEmail).mock.calls) {
      expect(String(opts.html)).not.toContain(token);
    }
  });

  it("nem o e-mail do aprovador vai para a trilha", async () => {
    await equipe();
    const { ticket, token } = await osAguardandoAprovacao();
    await post({ token, decision: "APPROVED" });

    const trilha = await prisma.commercialFlowEvent.findMany({
      where: { ticketId: ticket.id },
    });
    for (const linha of trilha) {
      expect(JSON.stringify(linha)).not.toContain(APROVADOR);
    }
  });
});

describe("falha nos avisos não desfaz a decisão", () => {
  it("o sino falhando: 200 e a decisão continua gravada", async () => {
    await equipe();
    const { ticket, token } = await osAguardandoAprovacao();
    vi.mocked(createNotificationsIdempotent).mockRejectedValueOnce(
      new Error("banco fora do ar"),
    );

    const res = await post({ token, decision: "APPROVED" });

    expect(res.status).toBe(200);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("APPROVED");
  });

  it("o SMTP recusando (sem lançar): 200 e a decisão continua gravada", async () => {
    await equipe();
    const { ticket, token } = await osAguardandoAprovacao();
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error: "Invalid login: 535 authentication failed",
    });

    const res = await post({
      token,
      decision: "REJECTED",
      reason: "Sem orçamento no momento.",
    });

    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toMatch(/535|Invalid login/i);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("REJECTED");
  });

  it("o SMTP lançando (transporte quebrado): 200 e a decisão continua gravada", async () => {
    await equipe();
    const { ticket, token } = await osAguardandoAprovacao();
    vi.mocked(sendEmail).mockRejectedValue(new Error("ECONNREFUSED"));

    const res = await post({ token, decision: "APPROVED" });

    expect(res.status).toBe(200);
    expect(
      (await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } }))
        .triageState,
    ).toBe("APPROVED");
  });
});
