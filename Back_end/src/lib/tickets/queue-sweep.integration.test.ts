/**
 * Varredura da Fila e SLA, contra o Postgres real — 2C, etapa 8
 * (`docs/tickets-2c-fila-sla.md`, seção 3.7).
 *
 * O que só aparece com banco:
 *
 * - adiado cuja data já chegou recebe `QUEUE_ENTERED` — rodar a varredura de
 *   novo não duplica (reserva por CAS reusada de `ticket-email-delivery.ts`);
 * - `Task.startedAt` detectado dispara `EXECUTION_STARTED`, uma vez só;
 * - reenvio de `FAILED` respeita o teto de `MAX_EMAIL_ATTEMPTS` — depois
 *   disso, a varredura para de tentar;
 * - falha de SMTP nunca propaga nem derruba o ciclo: vira `FAILED` gravado;
 * - concorrência real (`Promise.all`) nunca duplica um envio nem uma
 *   notificação de SLA;
 * - `tenantId` de outro tenant é ignorado, mesmo existindo candidato válido;
 * - `dryRun` conta sem gravar nem enviar nada;
 * - orçamento mínimo devolve `partial: true` sem travar o ciclo;
 * - alertas de SLA no sino (`ticket.sla_at_risk`/`ticket.sla_breached`) saem
 *   uma vez por prazo (dedupKey = tipo + chamado + `slaStartDueAt`), e uma
 *   reclassificação que move o prazo gera ocorrência NOVA;
 * - legado (`queueEnteredAt` nulo) nunca recebe aviso, mesmo com Task
 *   iniciada;
 * - o chamado na posição 301 — além do teto de EXIBIÇÃO de `QUEUE_LIMIT` —
 *   recebe alerta de SLA, inclusive sob varreduras simultâneas, e tirar o
 *   corte não muda nada do que a tela já mostrava nas 300 primeiras
 *   posições.
 *
 * **D17 (seção 9.1 do planejamento).** Quem recebe os alertas no sino é
 * `resolveTicketTeam` (`notifications.ts`): uma conta legada só entra quando
 * `assertTicketsAccess` comprova o acesso existente, a conta está ativa e a
 * permissão de admin/espaço é pertinente. Vínculo revogado falha fechado.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/queue-sweep.integration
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
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...actual, sendEmail: vi.fn() };
});
vi.mock("@backend/lib/observability/logger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/observability/logger")>();
  return { ...actual, logWarn: vi.fn().mockResolvedValue(undefined) };
});

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import type { BusinessWindow } from "./business-calendar";
import { listTicketQueue, QUEUE_LIMIT } from "./queue-repository";
import { runTicketQueueSweep, SLA_PHASE_BUDGET_SHARE } from "./queue-sweep";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";
const OUTRO_TENANT = `outro-${randomUUID().slice(0, 8)}`;

const JANELA: BusinessWindow = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: "America/Sao_Paulo",
};

/** Instante FIXO, dentro do expediente padrão (quinta-feira, 10h) — usado
 *  nos testes de alerta de SLA, para o cálculo de risco não depender da
 *  hora real em que a suíte roda. */
const AGORA_UTIL = new Date("2026-09-24T10:00:00-03:00");

const ticketIds: string[] = [];
const taskIds: string[] = [];
const userIds: string[] = [];
let seq = 150_000;

async function ticket(
  overrides: {
    tenantId?: string;
    queueEnteredAt?: Date | null;
    slaClass?: "STANDARD" | "URGENT" | null;
    slaStartDueAt?: Date | null;
    taskId?: string | null;
  } = {},
) {
  seq += 1;
  const data = {
    tenantId: overrides.tenantId ?? TENANT_ID,
    space: SPACE,
    number: seq,
    code: `FS-${seq}`,
    type: "suporte",
    requesterName: "Solicitante",
    requesterEmail: `req-${randomUUID()}@example.test`,
    status: "OPEN" as const,
    priority: "MEDIUM" as const,
    triageState: "READY" as const,
    billingKind: "NON_BILLABLE_OTHER" as const,
    triagedAt: new Date(),
    estimatedMinutes: 60,
    queueEnteredAt:
      overrides.queueEnteredAt === undefined
        ? new Date(Date.now() - 5 * 60_000)
        : overrides.queueEnteredAt,
    slaClass: overrides.slaClass ?? null,
    slaStartDueAt: overrides.slaStartDueAt ?? null,
    taskId: overrides.taskId ?? null,
  };
  const t = await prisma.ticket.create({ data });
  ticketIds.push(t.id);
  return t;
}

async function taskComecada(startedAt: Date | null = new Date()) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Task ${randomUUID()}`,
      status: startedAt ? "IN_PROGRESS" : "TODO",
      startedAt,
    },
    select: { id: true },
  });
  taskIds.push(task.id);
  return task.id;
}

async function vincularTask(ticketId: string, taskId: string) {
  await prisma.ticket.update({ where: { id: ticketId }, data: { taskId } });
  await prisma.task.update({ where: { id: taskId }, data: { ticketId } });
}

async function membro(role: string, spaces: string[] = [], tenant = TENANT_ID) {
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
    data: { tenantId: tenant, userId: u.id, role: "admin", active: true },
  });
  return u.id;
}

/** Conta legada: opera Tickets (`assertTicketsAccess`) mas SEM vínculo de
 *  tenant nenhum — ver a nota de D17 no cabeçalho. */
async function contaLegada(role: string, spaces: string[] = []) {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Legado",
      role,
      spaces,
    },
  });
  userIds.push(u.id);
  return u.id;
}

/**
 * `n` chamados de enchimento à frente na fila, em UMA inserção.
 *
 * `priority: HIGH` os põe antes de qualquer `LOW` (nível 2 da ordenação,
 * seção 3.2) — é assim que se empurra o chamado sob teste para além da 300ª
 * posição sem depender de datas.
 *
 * `queueEnteredAt: null` + `triagedAt` no passado = chamado LEGADO (D16):
 * entra na fila e ocupa posição, mas cai em `NO_SLA` e NUNCA é candidato a
 * e-mail (`queueEnteredAt: { lte: now }` não casa com NULL). Isso mantém o
 * teste focado na fase 3 (alertas de SLA), sem 100 envios de `QUEUE_ENTERED`
 * no caminho.
 */
async function encher(n: number) {
  const linhas = Array.from({ length: n }, () => {
    seq += 1;
    return {
      id: randomUUID(),
      tenantId: TENANT_ID,
      space: SPACE,
      number: seq,
      code: `FS-${seq}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      status: "OPEN" as const,
      priority: "HIGH" as const,
      triageState: "READY" as const,
      billingKind: "NON_BILLABLE_OTHER" as const,
      triagedAt: new Date(AGORA_UTIL.getTime() - 30 * 24 * 3_600_000),
      estimatedMinutes: 60,
      queueEnteredAt: null,
      slaClass: null,
      slaStartDueAt: null,
    };
  });
  await prisma.ticket.createMany({ data: linhas });
  ticketIds.push(...linhas.map((l) => l.id));
}

/** Marca um aviso como já enviado, para isolar a fase 3 das fases 1 e 2. */
async function avisoJaEnviado(ticketId: string, kind: "QUEUE_ENTERED") {
  await prisma.ticketEmailDelivery.create({
    data: { ticketId, kind, status: "SENT", attempts: 1, sentAt: new Date() },
  });
}

const notificacoesDoTicket = async (ticketId: string) =>
  prisma.notification.findMany({
    where: { entityType: "ticket", entityId: ticketId },
  });

beforeEach(async () => {
  vi.mocked(sendEmail).mockReset();
  await prisma.tenant.upsert({
    where: { id: TENANT_ID },
    create: { id: TENANT_ID, slug: TENANT_ID, name: TENANT_ID },
    update: {},
  });
  await prisma.tenant.upsert({
    where: { id: OUTRO_TENANT },
    create: { id: OUTRO_TENANT, slug: OUTRO_TENANT, name: OUTRO_TENANT },
    update: {},
  });
  await prisma.companyInfo.upsert({
    where: { tenantId: TENANT_ID },
    create: { tenantId: TENANT_ID, ...JANELA },
    update: { ...JANELA },
  });
  await prisma.companyCalendarException.deleteMany({
    where: { tenantId: TENANT_ID },
  });
  await prisma.ticketQueueSettings.upsert({
    where: { tenantId: TENANT_ID },
    create: {
      tenantId: TENANT_ID,
      slaUrgentBusinessDays: 1,
      slaStandardBusinessDays: 3,
      queueParallelism: 1,
    },
    update: { queueParallelism: 1 },
  });
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  const u = userIds.splice(0);
  if (t.length) {
    await prisma.notification.deleteMany({
      where: { entityType: "ticket", entityId: { in: t } },
    });
    await prisma.ticketEmailAttempt.deleteMany({
      where: { delivery: { ticketId: { in: t } } },
    });
    await prisma.ticketEmailDelivery.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  }
  if (k.length) await prisma.task.deleteMany({ where: { id: { in: k } } });
  if (u.length) {
    await prisma.tenantMembership.deleteMany({ where: { userId: { in: u } } });
    await prisma.user.deleteMany({ where: { id: { in: u } } });
  }
});

describe("QUEUE_ENTERED — adiados que chegaram à data", () => {
  it("adiado cuja data já chegou: um aviso, mesmo em DUAS execuções", async () => {
    vi.mocked(sendEmail).mockResolvedValue({ success: true });
    const t = await ticket({ queueEnteredAt: new Date(Date.now() - 60_000) });

    const r1 = await runTicketQueueSweep({});
    expect(r1.queueEnteredSent).toBe(1);

    const r2 = await runTicketQueueSweep({});
    expect(r2.queueEnteredSent).toBe(0);
    expect(r2.queueEnteredChecked).toBe(0); // já SENT: nem entra nos candidatos

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const entrega = await prisma.ticketEmailDelivery.findUniqueOrThrow({
      where: { ticketId_kind: { ticketId: t.id, kind: "QUEUE_ENTERED" } },
    });
    expect(entrega.status).toBe("SENT");
  });

  it("adiado cuja data ainda não chegou: nada é tentado", async () => {
    await ticket({ queueEnteredAt: new Date(Date.now() + 60 * 60_000) });

    const r = await runTicketQueueSweep({});

    expect(r.queueEnteredChecked).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("falha de SMTP: FAILED gravado, nunca propaga", async () => {
    vi.mocked(sendEmail).mockRejectedValue(
      new Error("connect ECONNREFUSED 127.0.0.1:587 user=admin@empresa.test"),
    );
    const t = await ticket({ queueEnteredAt: new Date(Date.now() - 60_000) });

    const r = await runTicketQueueSweep({});

    expect(r.queueEnteredFailed).toBe(1);
    const entrega = await prisma.ticketEmailDelivery.findUniqueOrThrow({
      where: { ticketId_kind: { ticketId: t.id, kind: "QUEUE_ENTERED" } },
    });
    expect(entrega.status).toBe("FAILED");
    expect(entrega.lastError).not.toContain("127.0.0.1");
  });

  it("reenvia FAILED, limitado a 3 tentativas — depois disso, para de tentar", async () => {
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error: "sempre falha",
    });
    const t = await ticket({ queueEnteredAt: new Date(Date.now() - 60_000) });
    // Simula 2 tentativas anteriores já falhas — a varredura faz a 3ª.
    await prisma.ticketEmailDelivery.create({
      data: {
        ticketId: t.id,
        kind: "QUEUE_ENTERED",
        status: "FAILED",
        attempts: 2,
      },
    });

    const r1 = await runTicketQueueSweep({});
    expect(r1.queueEnteredChecked).toBe(1);
    expect(r1.queueEnteredFailed).toBe(1);
    const depois3 = await prisma.ticketEmailDelivery.findUniqueOrThrow({
      where: { ticketId_kind: { ticketId: t.id, kind: "QUEUE_ENTERED" } },
    });
    expect(depois3.attempts).toBe(3);

    // 4ª tentativa: o teto foi atingido, a varredura nem tenta.
    const r2 = await runTicketQueueSweep({});
    expect(r2.queueEnteredChecked).toBe(0);
    expect(sendEmail).toHaveBeenCalledTimes(1); // só a 3ª rodou nesta suíte
  });

  it("concorrência: 2 a 5 execuções simultâneas → um envio só", async () => {
    vi.mocked(sendEmail).mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ success: true }), 20),
        ),
    );
    await ticket({ queueEnteredAt: new Date(Date.now() - 60_000) });

    const resultados = await Promise.all(
      Array.from({ length: 5 }, () => runTicketQueueSweep({})),
    );

    const totalSent = resultados.reduce(
      (acc, r) => acc + r.queueEnteredSent,
      0,
    );
    expect(totalSent).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("tenantId de outro tenant é ignorado", async () => {
    await ticket({
      tenantId: OUTRO_TENANT,
      queueEnteredAt: new Date(Date.now() - 60_000),
    });

    const r = await runTicketQueueSweep({});

    expect(r.queueEnteredChecked).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("EXECUTION_STARTED — Task.startedAt detectado", () => {
  it("task iniciada: um aviso", async () => {
    vi.mocked(sendEmail).mockResolvedValue({ success: true });
    const t = await ticket({ queueEnteredAt: new Date(Date.now() - 60_000) });
    const taskId = await taskComecada(new Date());
    await vincularTask(t.id, taskId);

    const r = await runTicketQueueSweep({});

    expect(r.executionStartedSent).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const entrega = await prisma.ticketEmailDelivery.findUniqueOrThrow({
      where: { ticketId_kind: { ticketId: t.id, kind: "EXECUTION_STARTED" } },
    });
    expect(entrega.status).toBe("SENT");
  });

  it("rodar de novo não duplica", async () => {
    vi.mocked(sendEmail).mockResolvedValue({ success: true });
    const t = await ticket({ queueEnteredAt: new Date(Date.now() - 60_000) });
    const taskId = await taskComecada(new Date());
    await vincularTask(t.id, taskId);

    await runTicketQueueSweep({});
    const r2 = await runTicketQueueSweep({});

    expect(r2.executionStartedSent).toBe(0);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("task ainda não iniciada: nada é tentado", async () => {
    const t = await ticket({ queueEnteredAt: new Date(Date.now() - 60_000) });
    // Isola a fase de EXECUTION_STARTED: sem isto, o mesmo chamado também
    // seria candidato a QUEUE_ENTERED (fase 1), o que confundiria a
    // contagem de `sendEmail` desta fase.
    await prisma.ticketEmailDelivery.create({
      data: {
        ticketId: t.id,
        kind: "QUEUE_ENTERED",
        status: "SENT",
        attempts: 1,
        sentAt: new Date(),
      },
    });
    const taskId = await taskComecada(null);
    await vincularTask(t.id, taskId);

    const r = await runTicketQueueSweep({});

    expect(r.executionStartedChecked).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("chamado LEGADO (sem queueEnteredAt): nunca recebe aviso, mesmo com Task iniciada", async () => {
    const t = await ticket({ queueEnteredAt: null });
    const taskId = await taskComecada(new Date());
    await vincularTask(t.id, taskId);

    const r = await runTicketQueueSweep({});

    expect(r.executionStartedChecked).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
    const entrega = await prisma.ticketEmailDelivery.findUnique({
      where: { ticketId_kind: { ticketId: t.id, kind: "EXECUTION_STARTED" } },
    });
    expect(entrega).toBeNull();
  });
});

describe("dryRun", () => {
  it("conta o que faria e não grava nem envia nada", async () => {
    const adiado = await ticket({
      queueEnteredAt: new Date(Date.now() - 60_000),
    });
    const emAtendimento = await ticket({
      queueEnteredAt: new Date(Date.now() - 60_000),
    });
    const taskId = await taskComecada(new Date());
    await vincularTask(emAtendimento.id, taskId);

    const r = await runTicketQueueSweep({ dryRun: true });

    expect(r.wouldSendQueueEntered).toBeGreaterThanOrEqual(1);
    expect(r.wouldSendExecutionStarted).toBeGreaterThanOrEqual(1);
    expect(sendEmail).not.toHaveBeenCalled();
    const entregas = await prisma.ticketEmailDelivery.count({
      where: { ticketId: { in: [adiado.id, emAtendimento.id] } },
    });
    expect(entregas).toBe(0);
  });
});

/**
 * SMTP degradado não pode calar os alertas de SLA (etapa 11).
 *
 * O transporte tolera até ~23 s por mensagem (`connectionTimeout` e
 * `greetingTimeout` de 8 s + `socketTimeout` de 15 s, `email/sender.ts`).
 * Enquanto as fases de e-mail rodavam primeiro, DUAS mensagens presas
 * consumiam os 45 s do ciclo e nenhum alerta de SLA saía — ciclo após ciclo,
 * exatamente quando o sistema já estava degradado e os chamados começavam a
 * acumular. A fase de SLA passou a rodar ANTES do SMTP.
 */
describe("SMTP degradado x alertas de SLA", () => {
  it("SMTP lento a ponto de estourar o orçamento: o alerta de SLA sai assim mesmo", async () => {
    const a = await membro("admin");
    // Um envio que sozinho consome mais que o ciclo inteiro — o SMTP travado
    // do mundo real, sem esperar de verdade os 23 s do socketTimeout.
    vi.mocked(sendEmail).mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ success: true }), 400),
        ),
    );
    // Candidato a QUEUE_ENTERED: é ele que vai prender o SMTP.
    await ticket({ queueEnteredAt: new Date(AGORA_UTIL.getTime() - 60_000) });
    // Candidato a alerta de SLA, já vencido.
    const vencido = await ticket({
      queueEnteredAt: new Date(AGORA_UTIL.getTime() - 10 * 24 * 3_600_000),
      slaClass: "STANDARD",
      slaStartDueAt: new Date(AGORA_UTIL.getTime() - 10 * 60_000),
    });
    await avisoJaEnviado(vencido.id, "QUEUE_ENTERED");

    // Orçamento menor que UM envio: se os e-mails viessem primeiro, a fase
    // de SLA não chegaria a rodar.
    const r = await runTicketQueueSweep({ now: AGORA_UTIL, budgetMs: 200 });

    expect(r.slaBreachedNotified).toBe(1);
    const minhas = (await notificacoesDoTicket(vencido.id)).filter(
      (n) => n.userId === a,
    );
    expect(minhas).toHaveLength(1);
  });

  it("falha de SMTP não impede o alerta de SLA nem propaga", async () => {
    const a = await membro("admin");
    vi.mocked(sendEmail).mockRejectedValue(new Error("smtp caiu"));
    const comEmail = await ticket({
      queueEnteredAt: new Date(AGORA_UTIL.getTime() - 60_000),
    });
    const vencido = await ticket({
      queueEnteredAt: new Date(AGORA_UTIL.getTime() - 10 * 24 * 3_600_000),
      slaClass: "STANDARD",
      slaStartDueAt: new Date(AGORA_UTIL.getTime() - 10 * 60_000),
    });
    await avisoJaEnviado(vencido.id, "QUEUE_ENTERED");

    const r = await runTicketQueueSweep({ now: AGORA_UTIL });

    // O alerta saiu...
    expect(r.slaBreachedNotified).toBe(1);
    expect(
      (await notificacoesDoTicket(vencido.id)).filter((n) => n.userId === a),
    ).toHaveLength(1);
    // ...e a falha do e-mail continua sendo registrada como FAILED, com o
    // contador de tentativas preservado para o teto de reenvio.
    const entrega = await prisma.ticketEmailDelivery.findUniqueOrThrow({
      where: {
        ticketId_kind: { ticketId: comEmail.id, kind: "QUEUE_ENTERED" },
      },
    });
    expect(entrega.status).toBe("FAILED");
    expect(entrega.attempts).toBe(1);
  });

  it("a fase de SLA cede a vez: fila enorme não impede os e-mails para sempre", async () => {
    // O problema simétrico. `SLA_PHASE_BUDGET_SHARE` limita a fase de SLA a
    // metade do ciclo justamente para a fase de e-mail nunca ficar sem vez.
    expect(SLA_PHASE_BUDGET_SHARE).toBeLessThan(1);

    vi.mocked(sendEmail).mockResolvedValue({ success: true });
    await encher(120); // fila grande, nenhum deles com SLA
    const novo = await ticket({
      queueEnteredAt: new Date(AGORA_UTIL.getTime() - 60_000),
    });

    const r = await runTicketQueueSweep({ now: AGORA_UTIL });

    // Mesmo com a fila grande examinada antes, o e-mail saiu no MESMO ciclo.
    expect(r.queueEnteredSent).toBe(1);
    const entrega = await prisma.ticketEmailDelivery.findUniqueOrThrow({
      where: { ticketId_kind: { ticketId: novo.id, kind: "QUEUE_ENTERED" } },
    });
    expect(entrega.status).toBe("SENT");
  });
});

describe("orçamento", () => {
  it("orçamento mínimo interrompe o ciclo e devolve partial: true", async () => {
    vi.mocked(sendEmail).mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ success: true }), 30),
        ),
    );
    await ticket({ queueEnteredAt: new Date(Date.now() - 60_000) });
    await ticket({ queueEnteredAt: new Date(Date.now() - 60_000) });

    const r = await runTicketQueueSweep({ budgetMs: 1 });

    expect(r.partial).toBe(true);
  });
});

describe("alertas de SLA no sino", () => {
  it("AT_RISK: avisa a equipe uma vez por prazo", async () => {
    const a = await membro("admin");
    const t = await ticket({
      queueEnteredAt: new Date(AGORA_UTIL.getTime() - 10 * 24 * 3_600_000),
      slaClass: "STANDARD",
      slaStartDueAt: new Date(AGORA_UTIL.getTime() + 10 * 60_000), // vence em 10 min
    });

    const r1 = await runTicketQueueSweep({ now: AGORA_UTIL });
    expect(r1.slaAtRiskNotified).toBe(1);
    expect(r1.slaBreachedNotified).toBe(0);

    const r2 = await runTicketQueueSweep({ now: AGORA_UTIL });
    expect(r2.slaAtRiskNotified).toBe(0); // mesmo prazo: já avisado

    const minhas = (await notificacoesDoTicket(t.id)).filter(
      (n) => n.userId === a,
    );
    expect(minhas).toHaveLength(1);
    expect(minhas[0].type).toBe("ticket.sla_at_risk");
  });

  it("BREACHED: avisa a equipe", async () => {
    await membro("admin");
    const t = await ticket({
      queueEnteredAt: new Date(AGORA_UTIL.getTime() - 10 * 24 * 3_600_000),
      slaClass: "STANDARD",
      slaStartDueAt: new Date(AGORA_UTIL.getTime() - 10 * 60_000), // já venceu
    });

    const r = await runTicketQueueSweep({ now: AGORA_UTIL });

    expect(r.slaBreachedNotified).toBe(1);
    const notifs = await notificacoesDoTicket(t.id);
    expect(notifs.some((n) => n.type === "ticket.sla_breached")).toBe(true);
  });

  it("reclassificação (novo slaStartDueAt) gera ocorrência NOVA", async () => {
    const a = await membro("admin");
    const prazo1 = new Date(AGORA_UTIL.getTime() + 10 * 60_000);
    const t = await ticket({
      queueEnteredAt: new Date(AGORA_UTIL.getTime() - 10 * 24 * 3_600_000),
      slaClass: "STANDARD",
      slaStartDueAt: prazo1,
    });
    await runTicketQueueSweep({ now: AGORA_UTIL });

    // Reclassificação move o prazo (o que `reclassifyQueueEntry`, etapa 5,
    // faria) — simulado aqui direto no banco, sem reabrir a rota de PATCH.
    const prazo2 = new Date(AGORA_UTIL.getTime() + 5 * 60_000);
    await prisma.ticket.update({
      where: { id: t.id },
      data: { slaClass: "URGENT", slaStartDueAt: prazo2 },
    });

    const r2 = await runTicketQueueSweep({ now: AGORA_UTIL });
    expect(r2.slaAtRiskNotified).toBe(1); // ocorrência nova, prazo diferente

    // Filtra pelo admin desta suíte — a `leadforge_test` pode ter outros
    // admins seedados com vínculo ativo no tenant, também avisados por
    // `resolveTicketTeam` (fora do controle deste teste).
    const notifs = (await notificacoesDoTicket(t.id)).filter(
      (n) => n.userId === a,
    );
    expect(notifs).toHaveLength(2);
  });

  it("chamado sem SLA (NO_SLA) nunca gera alerta", async () => {
    await membro("admin");
    await ticket({
      queueEnteredAt: new Date(AGORA_UTIL.getTime() - 60_000),
      slaClass: null,
      slaStartDueAt: null,
    });

    const r = await runTicketQueueSweep({ now: AGORA_UTIL });

    expect(r.slaAtRiskNotified).toBe(0);
    expect(r.slaBreachedNotified).toBe(0);
  });

  /**
   * O corte de 300 é de PAGINAÇÃO da tela, não do que o sistema enxerga.
   *
   * Antes desta correção, `runTicketQueueSweep` percorria `queue.items` de
   * uma leitura cortada em `QUEUE_LIMIT`: o chamado na posição 301 nunca
   * recebia alerta no sino. E não era um azar qualquer — pela ordenação da
   * seção 3.2, quem cai depois da 300ª é o de MENOR prioridade, exatamente o
   * perfil que envelhece até vencer sem ninguém olhar. O corte escondia o
   * caso que o alerta existe para pegar.
   */
  it("posição 301: chamado vencido além do corte de 300 recebe alerta", async () => {
    const a = await membro("admin");
    await encher(QUEUE_LIMIT); // 300 chamados HIGH à frente
    // LOW entra depois de todo HIGH (nível 2 da ordenação) → posição 301.
    const alvo = await ticket({
      queueEnteredAt: new Date(AGORA_UTIL.getTime() - 10 * 24 * 3_600_000),
      slaClass: "STANDARD",
      slaStartDueAt: new Date(AGORA_UTIL.getTime() - 10 * 60_000), // já venceu
    });
    await prisma.ticket.update({
      where: { id: alvo.id },
      data: { priority: "LOW" },
    });
    await avisoJaEnviado(alvo.id, "QUEUE_ENTERED"); // isola a fase 3

    // A leitura da TELA continua cortando — o teto de exibição não mudou.
    const daTela = await listTicketQueue(AGORA_UTIL, SPACE);
    expect(daTela.items).toHaveLength(QUEUE_LIMIT);
    expect(daTela.items.some((i) => i.id === alvo.id)).toBe(false);

    // A leitura do CRON vê a fila inteira.
    const doCron = await listTicketQueue(AGORA_UTIL, SPACE, null);
    const posicao = doCron.items.find((i) => i.id === alvo.id);
    expect(posicao).toBeDefined();
    expect(posicao!.position).toBeGreaterThan(QUEUE_LIMIT);
    expect(posicao!.clockState).toBe("BREACHED");

    const r = await runTicketQueueSweep({ now: AGORA_UTIL });

    expect(r.slaBreachedNotified).toBeGreaterThanOrEqual(1);
    const minhas = (await notificacoesDoTicket(alvo.id)).filter(
      (n) => n.userId === a,
    );
    expect(minhas).toHaveLength(1);
    expect(minhas[0].type).toBe("ticket.sla_breached");
  });

  /**
   * Tirar o corte não pode mudar a resposta que a tela já dava. `sortQueue`
   * sempre rodou sobre TODOS os membros antes do `slice`, e
   * `simulateQueueStarts` é sequencial (a previsão do item `i` depende só dos
   * anteriores) — então os 300 primeiros têm de sair idênticos nas duas
   * leituras, campo a campo. Se um dia alguém tornar a simulação dependente
   * do tamanho da lista, este teste cai.
   */
  it("sem o corte, os 300 primeiros saem idênticos aos da tela", async () => {
    await encher(QUEUE_LIMIT + 5);

    const daTela = await listTicketQueue(AGORA_UTIL, SPACE);
    const doCron = await listTicketQueue(AGORA_UTIL, SPACE, null);

    expect(daTela.items).toHaveLength(QUEUE_LIMIT);
    expect(doCron.items.length).toBeGreaterThan(QUEUE_LIMIT);
    expect(doCron.items.slice(0, QUEUE_LIMIT)).toEqual(daTela.items);
  });

  /**
   * Concorrência no trecho que a correção acabou de alcançar: o chamado além
   * do corte. Cinco ciclos simultâneos (retry do n8n, duas instâncias) não
   * podem virar cinco avisos. A garantia é o `@@unique([tenantId, dedupKey])`
   * de `Notification` com `skipDuplicates` — nenhum lock novo foi
   * introduzido, e este teste é quem prova que isso continua bastando agora
   * que a lista ficou maior.
   */
  it("posição 301 sob concorrência: 5 varreduras simultâneas → um aviso só", async () => {
    const a = await membro("admin");
    await encher(QUEUE_LIMIT);
    const alvo = await ticket({
      queueEnteredAt: new Date(AGORA_UTIL.getTime() - 10 * 24 * 3_600_000),
      slaClass: "STANDARD",
      slaStartDueAt: new Date(AGORA_UTIL.getTime() - 10 * 60_000),
    });
    await prisma.ticket.update({
      where: { id: alvo.id },
      data: { priority: "LOW" },
    });
    await avisoJaEnviado(alvo.id, "QUEUE_ENTERED");

    // Orçamento explícito e folgado: o assunto aqui é a corrida, não o teto
    // de tempo — cinco simulações de fila em paralelo não podem fazer um
    // ciclo desistir no meio e mascarar o resultado.
    const resultados = await Promise.all(
      Array.from({ length: 5 }, () =>
        runTicketQueueSweep({ now: AGORA_UTIL, budgetMs: 120_000 }),
      ),
    );

    // Somando todos os ciclos, a notificação foi gravada UMA vez.
    const total = resultados.reduce((acc, r) => acc + r.slaBreachedNotified, 0);
    expect(total).toBe(1);
    const minhas = (await notificacoesDoTicket(alvo.id)).filter(
      (n) => n.userId === a,
    );
    expect(minhas).toHaveLength(1);
  });

  it("D17: conta legada autorizada recebe o alerta de SLA", async () => {
    const legado = await contaLegada("admin");
    const t = await ticket({
      queueEnteredAt: new Date(AGORA_UTIL.getTime() - 10 * 24 * 3_600_000),
      slaClass: "STANDARD",
      slaStartDueAt: new Date(AGORA_UTIL.getTime() - 10 * 60_000),
    });

    await runTicketQueueSweep({ now: AGORA_UTIL });

    const notifs = await notificacoesDoTicket(t.id);
    expect(notifs.some((n) => n.userId === legado)).toBe(true);
  });
});
