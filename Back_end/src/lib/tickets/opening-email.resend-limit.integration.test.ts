/**
 * O limite do REENVIO do aviso de abertura, contra o Postgres real.
 *
 * O que se vigia: o botão "Reenviar aviso" dispara e-mail do servidor. Sem freio,
 * um clique repetido ou um script martelam o SMTP e a caixa da equipe. O freio
 * precisa ser PERSISTENTE (vale entre instâncias e sobrevive a restart) e
 * ATÔMICO (dez pedidos simultâneos não leem todos "9 de 10").
 *
 * O tempo passa pelo `now` da chamada — nunca alterando o banco: as tentativas
 * são o próprio contador, e reescrevê-las para "simular espera" adulteraria o
 * que se quer provar.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/opening-email.resend-limit
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";

// UM único `sendEmail` falso, compartilhado por qualquer "instância" que os
// testes carreguem. Um módulo recarregado (`vi.resetModules`) que perdesse o
// mock chegaria ao sender REAL — e ao SMTP de verdade. Além deste mock, o setup
// global já aponta o SMTP para o loopback, porta 1, que recusa na hora
// (test/guard-smtp.ts).
const smtp = vi.hoisted(() => ({ sendEmail: vi.fn() }));

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...actual, sendEmail: smtp.sendEmail };
});
vi.mock("@backend/lib/observability/logger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/observability/logger")>();
  return { ...actual, logWarn: vi.fn().mockResolvedValue(undefined) };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { sendEmail } from "@backend/lib/email/sender";
import { logWarn } from "@backend/lib/observability/logger";
import { createTicket } from "./repository";
import {
  RESEND_LIMITS,
  deliverOpeningEmail,
  type OpeningEmailOutcome,
} from "./opening-email";
import { saveTicketNotificationConfig } from "./notification-config";
import type { PublicTicketInput } from "./validation";

const SPACE = "myfamily";
const TENANT_A = "leadforge";
const TENANT_B = `limite-${randomUUID().slice(0, 8)}`;
const CONFIGURADO = "atendimento@equipe.test";
const SEGREDO = "senha-super-secreta-9f3a";
const ERRO_CRU = `Invalid login: 535 5.7.8 authentication failed for smtp.hostinger.com user=admin@hostinger.com pass=${SEGREDO}`;

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));

const ticketIds: string[] = [];
const taskIds: string[] = [];

const MIN = 60_000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;
const T0 = new Date("2026-09-21T12:00:00.000Z");
const em = (ms: number) => new Date(T0.getTime() + ms);

async function novaOS() {
  const { ticket } = await createTicket({
    space: SPACE,
    type: "suporte",
    category: "site_b2b",
    subject: `Chamado ${randomUUID()}`,
    requesterName: "Joana da Silva",
    requesterEmail: "solicitante.secreto@cliente.test",
    priority: "HIGH",
    consent: true,
  } as PublicTicketInput);
  ticketIds.push(ticket.id);
  if (ticket.taskId) taskIds.push(ticket.taskId);
  return ticket;
}

const usuario = () => `user-${randomUUID()}`;

const reenviar = (osId: string, userId: string, now: Date = T0) =>
  deliverOpeningEmail(osId, { trigger: "RESEND", requestedById: userId, now });

const falhar = () =>
  vi.mocked(sendEmail).mockResolvedValue({ success: false, error: ERRO_CRU });

const entregaDe = async (osId: string) => {
  await prisma.ticketEmailDelivery.createMany({
    data: [{ ticketId: osId, kind: "OPENING" }],
    skipDuplicates: true,
  });
  return prisma.ticketEmailDelivery.findUniqueOrThrow({
    where: { ticketId_kind: { ticketId: osId, kind: "OPENING" } },
  });
};

const tentativasDe = async (osId: string) =>
  prisma.ticketEmailAttempt.findMany({
    where: { delivery: { ticketId: osId } },
    orderBy: { startedAt: "asc" },
  });

/** Preenche o histórico: `n` tentativas de REENVIO já gravadas, como se tivessem acontecido. */
async function preencher(
  deliveryId: string,
  n: number,
  opts: {
    tenantId?: string;
    por?: (i: number) => string;
    quando: (i: number) => Date;
    outcome?: "SENT" | "FAILED" | "SKIPPED" | null;
  },
) {
  await prisma.ticketEmailAttempt.createMany({
    data: Array.from({ length: n }, (_, i) => ({
      deliveryId,
      tenantId: opts.tenantId ?? TENANT_A,
      trigger: "RESEND" as const,
      requestedById: opts.por ? opts.por(i) : usuario(),
      startedAt: opts.quando(i),
      finishedAt: opts.outcome === null ? null : opts.quando(i),
      outcome: opts.outcome === undefined ? "FAILED" : opts.outcome,
    })),
  });
}

/**
 * Uma SEGUNDA cópia do módulo, como um processo novo: registro de módulos
 * limpo e, se pedido, cliente Prisma e pool próprios. O `sendEmail` é
 * registrado à mão para o mesmo falso — nunca se depende de como o Vitest
 * trata mocks depois do reset (foi assim que a primeira versão deste teste
 * alcançou o SMTP real).
 */
async function carregarOutraInstancia(opts: { novoCliente: boolean }) {
  const g = globalThis as { prisma?: PrismaClient };
  const original = g.prisma;
  if (opts.novoCliente) delete g.prisma;
  vi.resetModules();
  vi.doMock("@backend/lib/email/sender", async (importOriginal) => {
    const actual =
      await importOriginal<typeof import("@backend/lib/email/sender")>();
    return { ...actual, sendEmail: smtp.sendEmail };
  });
  const [mod, cliente] = await Promise.all([
    import("./opening-email"),
    import("@backend/lib/prisma"),
  ]);
  g.prisma = original;
  return { deliver: mod.deliverOpeningEmail, prisma: cliente.prisma };
}

const enviados = () => vi.mocked(sendEmail).mock.calls.length;
const contar = (rs: OpeningEmailOutcome[], o: OpeningEmailOutcome["outcome"]) =>
  rs.filter((r) => r.outcome === o).length;

beforeEach(async () => {
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true });
  vi.mocked(logWarn).mockClear();
  await prisma.tenant.create({
    data: { id: TENANT_B, slug: TENANT_B, name: TENANT_B },
  });
  await prisma.ticketNotificationConfig.deleteMany({
    where: { tenantId: { in: [TENANT_A, TENANT_B] } },
  });
  await saveTicketNotificationConfig(TENANT_A, SPACE, {
    newTicketEmail: CONFIGURADO,
  });
  // Hermético: o teto por tenant conta TODAS as linhas do tenant, e um resíduo
  // de outra suíte que caiu no meio faria este teste falhar por outro motivo.
  await prisma.ticketEmailAttempt.deleteMany({
    where: { tenantId: { in: [TENANT_A, TENANT_B] } },
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  if (t.length) {
    // As tentativas saem em cascata com a entrega.
    await prisma.ticketEmailDelivery.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: t } },
    });
  }
  if (k.length) {
    await prisma.taskActiveSession.deleteMany({ where: { taskId: { in: k } } });
    await prisma.task.deleteMany({ where: { id: { in: k } } });
  }
  if (t.length) await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  await prisma.ticketEmailAttempt.deleteMany({
    where: { tenantId: { in: [TENANT_A, TENANT_B] } },
  });
  await prisma.ticketNotificationConfig.deleteMany({
    where: { tenantId: { in: [TENANT_A, TENANT_B] } },
  });
  await prisma.tenant.deleteMany({ where: { id: TENANT_B } });
});

describe("as tentativas ficam registradas", () => {
  it("o envio automático da criação grava uma tentativa CREATE, sem usuário", async () => {
    const os = await novaOS();

    await deliverOpeningEmail(os.id, { trigger: "CREATE", now: T0 });

    const [t, ...resto] = await tentativasDe(os.id);
    expect(resto).toHaveLength(0);
    expect(t).toMatchObject({
      trigger: "CREATE",
      requestedById: null,
      tenantId: TENANT_A,
      outcome: "SENT",
      errorCategory: null,
    });
    expect(t.finishedAt).not.toBeNull();
  });

  it("um reenvio grava QUEM pediu, o desfecho e a categoria da falha", async () => {
    const os = await novaOS();
    const u = usuario();
    falhar();

    const r = await reenviar(os.id, u);

    expect(r.outcome).toBe("FAILED");
    const [t] = await tentativasDe(os.id);
    expect(t).toMatchObject({
      trigger: "RESEND",
      requestedById: u,
      outcome: "FAILED",
    });
    expect(t.errorCategory).toMatch(/credenciais/i);
  });

  it("NADA do erro cru chega ao registro, à entrega, ao log ou à resposta", async () => {
    const os = await novaOS();
    falhar();

    const r = await reenviar(os.id, usuario());

    const tudo = JSON.stringify({
      resposta: r,
      tentativas: await tentativasDe(os.id),
      entrega: await prisma.ticketEmailDelivery.findMany({
        where: { ticketId: os.id },
      }),
      logs: vi.mocked(logWarn).mock.calls,
    });
    // (Sem "535": um id ou um timestamp o contém por acaso.)
    for (const proibido of [
      SEGREDO,
      "hostinger",
      "admin@hostinger.com",
      "authentication failed",
      "Invalid login",
      CONFIGURADO,
      "solicitante.secreto",
    ]) {
      expect(tudo, proibido).not.toContain(proibido);
    }
  });

  it("exceção do transporte é gravada como falha, com a categoria", async () => {
    const os = await novaOS();
    vi.mocked(sendEmail).mockRejectedValue(
      new Error(`ECONNREFUSED 10.0.0.7:465 ${SEGREDO}`),
    );

    const r = await reenviar(os.id, usuario());

    expect(r.outcome).toBe("FAILED");
    const [t] = await tentativasDe(os.id);
    expect(t.outcome).toBe("FAILED");
    expect(JSON.stringify(t)).not.toMatch(
      new RegExp(`${SEGREDO}|10\\.0\\.0\\.7`),
    );
  });

  it("com o aviso já ENVIADO, o reenvio não envia, não grava tentativa e não gasta cota", async () => {
    const os = await novaOS();
    await deliverOpeningEmail(os.id, { trigger: "CREATE", now: T0 });
    vi.mocked(sendEmail).mockClear();
    const u = usuario();

    for (let i = 0; i < 20; i++) {
      const r = await reenviar(os.id, u, em(i * 5 * MIN));
      expect(r.outcome).toBe("ALREADY_SENT");
    }

    expect(enviados()).toBe(0);
    // Só a tentativa original: nenhuma linha de reenvio, nenhum bloqueio.
    expect(await tentativasDe(os.id)).toHaveLength(1);
  });
});

describe("intervalo mínimo entre reenvios da mesma OS", () => {
  it("um segundo reenvio logo em seguida é barrado — e não envia nada", async () => {
    const os = await novaOS();
    const u = usuario();
    falhar();
    await reenviar(os.id, u, T0);

    const r = await reenviar(os.id, u, em(20_000));

    expect(r).toMatchObject({
      outcome: "RATE_LIMITED",
      reason: "COOLDOWN",
      retryAfterSeconds: 40,
    });
    expect(enviados()).toBe(1);
  });

  it("o bloqueio não deixa rastro de envio: sem tentativa nova, sem reserva, sem contagem", async () => {
    const os = await novaOS();
    const u = usuario();
    falhar();
    await reenviar(os.id, u, T0);
    const antes = await entregaDe(os.id);

    await reenviar(os.id, u, em(10_000));
    await reenviar(os.id, u, em(20_000));

    expect(await tentativasDe(os.id)).toHaveLength(1);
    const depois = await entregaDe(os.id);
    expect(depois.attempts).toBe(antes.attempts);
    expect(depois.claimedAt).toBeNull();
    expect(depois.status).toBe("FAILED");
  });

  it("passado o intervalo, o reenvio segue", async () => {
    const os = await novaOS();
    const u = usuario();
    falhar();
    await reenviar(os.id, u, T0);

    const r = await reenviar(os.id, u, em(RESEND_LIMITS.cooldownMs));

    expect(r.outcome).toBe("FAILED"); // foi ao SMTP de novo (que recusou)
    expect(enviados()).toBe(2);
  });

  it("vale para QUALQUER usuário: outro admin também espera", async () => {
    const os = await novaOS();
    falhar();
    await reenviar(os.id, usuario(), T0);

    const r = await reenviar(os.id, usuario(), em(5_000));

    expect(r).toMatchObject({ outcome: "RATE_LIMITED", reason: "COOLDOWN" });
  });
});

describe("teto de reenvios por OS", () => {
  it("cinco passam; o sexto é barrado com o tempo certo até liberar", async () => {
    const os = await novaOS();
    const u = usuario();
    falhar();
    for (let i = 0; i < RESEND_LIMITS.perTicket.max; i++) {
      // Espaçados de 2 min para não esbarrar no intervalo mínimo.
      const r = await reenviar(os.id, u, em(i * 2 * MIN));
      expect(r.outcome, `tentativa ${i + 1}`).toBe("FAILED");
    }

    const barrado = await reenviar(os.id, u, em(10 * MIN));

    expect(barrado).toMatchObject({
      outcome: "RATE_LIMITED",
      reason: "TICKET_LIMIT",
      // A mais antiga (T0) sai da janela de 24h em T0+24h; estamos em T0+10min.
      retryAfterSeconds: (DIA - 10 * MIN) / 1000,
    });
    expect(enviados()).toBe(5);
  });

  it("a janela desliza: quando a mais antiga sai, uma vaga abre", async () => {
    const os = await novaOS();
    const u = usuario();
    falhar();
    for (let i = 0; i < 5; i++) await reenviar(os.id, u, em(i * 2 * MIN));

    const cedo = await reenviar(os.id, u, em(DIA - MIN));
    const tarde = await reenviar(os.id, u, em(DIA + 1000));

    expect(cedo.outcome).toBe("RATE_LIMITED");
    expect(tarde.outcome).toBe("FAILED");
    expect(enviados()).toBe(6);
  });

  it("é POR OS: esgotar uma não afeta outra", async () => {
    const a = await novaOS();
    const b = await novaOS();
    const u = usuario();
    falhar();
    for (let i = 0; i < 5; i++) await reenviar(a.id, u, em(i * 2 * MIN));

    expect((await reenviar(a.id, u, em(11 * MIN))).outcome).toBe(
      "RATE_LIMITED",
    );
    expect((await reenviar(b.id, u, em(11 * MIN))).outcome).toBe("FAILED");
  });

  it("falhas CONTAM: o teto existe para não martelar um SMTP que já recusa", async () => {
    const os = await novaOS();
    falhar();
    for (let i = 0; i < 5; i++)
      await reenviar(os.id, usuario(), em(i * 2 * MIN));

    const tentativas = await tentativasDe(os.id);
    expect(tentativas.every((t) => t.outcome === "FAILED")).toBe(true);
    expect((await reenviar(os.id, usuario(), em(11 * MIN))).outcome).toBe(
      "RATE_LIMITED",
    );
  });

  it("tentativa SEM desfecho (processo que caiu no meio) também conta", async () => {
    // O `NOT` sobre coluna nula descartaria estas linhas em silêncio: o limite
    // ficaria furado justamente por quem derruba o processo no meio.
    const os = await novaOS();
    const d = await entregaDe(os.id);
    await preencher(d.id, 5, {
      quando: (i) => em(-(i + 1) * 5 * MIN),
      outcome: null,
    });

    const r = await reenviar(os.id, usuario(), T0);

    expect(r).toMatchObject({
      outcome: "RATE_LIMITED",
      reason: "TICKET_LIMIT",
    });
    expect(enviados()).toBe(0);
  });
});

describe("teto por usuário", () => {
  it("o usuário que esgotou a cota é barrado em OUTRA OS; outro usuário segue", async () => {
    const historico = await novaOS();
    const alvo = await novaOS();
    const u = usuario();
    const d = await entregaDe(historico.id);
    // 10 reenvios na última hora, em OSs variadas (aqui, na mesma linha de
    // histórico — o que importa é o autor e o tenant).
    await preencher(d.id, RESEND_LIMITS.perUser.max, {
      por: () => u,
      quando: (i) => em(-(i + 1) * 3 * MIN),
    });

    const barrado = await reenviar(alvo.id, u, T0);
    const outro = await reenviar(alvo.id, usuario(), T0);

    expect(barrado).toMatchObject({
      outcome: "RATE_LIMITED",
      reason: "USER_LIMIT",
    });
    // O 10º mais recente foi há 30 min: libera em 30 min.
    expect((barrado as { retryAfterSeconds: number }).retryAfterSeconds).toBe(
      (HORA - 30 * MIN) / 1000,
    );
    expect(outro.outcome).toBe("SENT");
    expect(enviados()).toBe(1);
  });

  it("a cota do usuário é POR TENANT: o mesmo usuário em outro tenant não é barrado", async () => {
    // O lock é por tenant; contar o usuário só dentro do tenant é o que o faz
    // cobrir o recorte inteiro.
    await saveTicketNotificationConfig(TENANT_B, SPACE, {
      newTicketEmail: "equipe@tenant-b.test",
    });
    const historico = await novaOS();
    const u = usuario();
    const d = await entregaDe(historico.id);
    await preencher(d.id, RESEND_LIMITS.perUser.max, {
      por: () => u,
      quando: (i) => em(-(i + 1) * MIN),
    });
    const osB = await prisma.ticket.create({
      data: {
        tenantId: TENANT_B,
        space: SPACE,
        number: 960_000 + Math.floor(Math.random() * 9_000),
        code: `LB-${randomUUID().slice(0, 8)}`,
        type: "suporte",
        requesterName: "Solicitante",
        requesterEmail: `req-${randomUUID()}@cliente.test`,
      },
    });
    ticketIds.push(osB.id);

    const r = await reenviar(osB.id, u, T0);

    expect(r.outcome).toBe("SENT");
  });
});

describe("teto por tenant", () => {
  it("com a cota do tenant esgotada, NINGUÉM reenvia — e outro tenant não é afetado", async () => {
    await saveTicketNotificationConfig(TENANT_B, SPACE, {
      newTicketEmail: "equipe@tenant-b.test",
    });
    const historico = await novaOS();
    const alvo = await novaOS();
    const d = await entregaDe(historico.id);
    // 30 reenvios por 30 pessoas diferentes nos últimos 10 min.
    await preencher(d.id, RESEND_LIMITS.perTenant.max, {
      quando: (i) => em(-(i + 1) * 20_000),
    });
    const osB = await prisma.ticket.create({
      data: {
        tenantId: TENANT_B,
        space: SPACE,
        number: 950_000 + Math.floor(Math.random() * 9_000),
        code: `LB-${randomUUID().slice(0, 8)}`,
        type: "suporte",
        requesterName: "Solicitante",
        requesterEmail: `req-${randomUUID()}@cliente.test`,
      },
    });
    ticketIds.push(osB.id);

    const barrado = await reenviar(alvo.id, usuario(), T0);
    const outroTenant = await reenviar(osB.id, usuario(), T0);

    expect(barrado).toMatchObject({
      outcome: "RATE_LIMITED",
      reason: "TENANT_LIMIT",
    });
    expect(outroTenant.outcome).toBe("SENT");
    expect(vi.mocked(sendEmail).mock.calls[0][0].to).toEqual([
      "equipe@tenant-b.test",
    ]);
  });

  it("quando vários limites estouram, informa o que demora MAIS — não o primeiro que apareceu", async () => {
    const historico = await novaOS();
    const alvo = await novaOS();
    const dHist = await entregaDe(historico.id);
    // Tenant esgotado: a 30ª mais recente foi há 10 min → libera em 50 min.
    await preencher(dHist.id, RESEND_LIMITS.perTenant.max, {
      quando: (i) => em(-(10 * MIN) + i * 10_000),
    });
    // E a própria OS acabou de ser reenviada: intervalo mínimo de 1 min.
    const dAlvo = await entregaDe(alvo.id);
    await preencher(dAlvo.id, 1, { quando: () => em(-10_000) });

    const r = await reenviar(alvo.id, usuario(), T0);

    expect(r).toMatchObject({
      outcome: "RATE_LIMITED",
      reason: "TENANT_LIMIT",
    });
    // A tentativa recente da própria OS também entra na contagem do tenant
    // (31 linhas): a 30ª mais recente é a de -590s, não a de -600s.
    expect((r as { retryAfterSeconds: number }).retryAfterSeconds).toBe(
      (HORA - 590_000) / 1000,
    );
  });
});

describe("o que NÃO sofre limite, ou não conta", () => {
  it("o envio automático da criação nunca é barrado — mesmo com o tenant esgotado", async () => {
    const historico = await novaOS();
    const d = await entregaDe(historico.id);
    await preencher(d.id, 100, { quando: (i) => em(-(i + 1) * 1000) });
    const os = await novaOS();

    const r = await deliverOpeningEmail(os.id, { trigger: "CREATE", now: T0 });

    expect(r.outcome).toBe("SENT");
  });

  it("uma OS nova não conta na cota — só os REENVIOS contam", async () => {
    // Abrir OSs no mesmo tenant não pode consumir a cota de reenvio.
    const u = usuario();
    for (let i = 0; i < 12; i++) {
      const os = await novaOS();
      await deliverOpeningEmail(os.id, { trigger: "CREATE", now: T0 });
    }
    const faltosa = await novaOS();
    falhar();

    const r = await reenviar(faltosa.id, u, T0);

    expect(r.outcome).toBe("FAILED"); // foi ao SMTP: não foi barrado
  });

  it("SEM destinatário: registra SKIPPED, não conta, e cadastrar o e-mail destrava na hora", async () => {
    // Nenhum SMTP foi acionado — não há o que proteger. E barrar aqui
    // obrigaria quem acabou de cadastrar o e-mail a esperar o intervalo.
    // Tenant B: sem cadastro e sem fallback para o endereço do espaço nem para
    // o remetente global — não há a quem avisar.
    vi.stubEnv("SMTP_USER", "remetente-da-plataforma@smtp.test");
    vi.stubEnv("SMTP_PASS", "nao-e-senha-real");
    const os = await prisma.ticket.create({
      data: {
        tenantId: TENANT_B,
        space: SPACE,
        number: 940_000 + Math.floor(Math.random() * 9_000),
        code: `LB-${randomUUID().slice(0, 8)}`,
        type: "suporte",
        requesterName: "Solicitante",
        requesterEmail: `req-${randomUUID()}@cliente.test`,
      },
    });
    ticketIds.push(os.id);
    const u = usuario();

    for (let i = 0; i < 8; i++) {
      const r = await reenviar(os.id, u, em(i * 1000));
      expect(r.outcome, `tentativa ${i + 1}`).toBe("SKIPPED");
    }
    const registradas = await tentativasDe(os.id);
    expect(registradas).toHaveLength(8);
    expect(registradas.every((t) => t.outcome === "SKIPPED")).toBe(true);
    expect(enviados()).toBe(0);

    await saveTicketNotificationConfig(TENANT_B, SPACE, {
      newTicketEmail: "equipe@tenant-b.test",
    });
    const depois = await reenviar(os.id, u, em(9 * 1000));

    expect(depois.outcome).toBe("SENT");
  });
});

describe("concorrência", () => {
  it("doze OSs, MESMO usuário, ao mesmo tempo: EXATAMENTE dez passam", async () => {
    // Sem o lock, todos leriam "0 de 10" antes de qualquer um gravar e os doze
    // passariam. É o defeito que o lock por tenant existe para impedir.
    const oss = [];
    for (let i = 0; i < 12; i++) oss.push(await novaOS());
    const u = usuario();
    vi.mocked(sendEmail).mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 40));
      return { success: true };
    });

    // Sem `now`: o relógio é lido DENTRO da reserva, depois do lock.
    const rs = await Promise.all(
      oss.map((os) =>
        deliverOpeningEmail(os.id, { trigger: "RESEND", requestedById: u }),
      ),
    );

    expect(contar(rs, "SENT")).toBe(RESEND_LIMITS.perUser.max);
    expect(contar(rs, "RATE_LIMITED")).toBe(2);
    for (const r of rs.filter((x) => x.outcome === "RATE_LIMITED")) {
      expect(r).toMatchObject({ reason: "USER_LIMIT" });
    }
    expect(enviados()).toBe(RESEND_LIMITS.perUser.max);
    expect(
      await prisma.ticketEmailAttempt.count({
        where: { tenantId: TENANT_A, requestedById: u, trigger: "RESEND" },
      }),
    ).toBe(RESEND_LIMITS.perUser.max);
  });

  it("a MESMA OS, oito pedidos simultâneos: um só chega ao SMTP", async () => {
    const os = await novaOS();
    vi.mocked(sendEmail).mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 60));
      return { success: false, error: ERRO_CRU };
    });

    const rs = await Promise.all(
      Array.from({ length: 8 }, () =>
        deliverOpeningEmail(os.id, {
          trigger: "RESEND",
          requestedById: usuario(),
        }),
      ),
    );

    expect(enviados()).toBe(1);
    expect(contar(rs, "FAILED")).toBe(1);
    for (const r of rs.filter((x) => x.outcome !== "FAILED")) {
      expect(["IN_PROGRESS", "RATE_LIMITED"]).toContain(r.outcome);
    }
    expect(await tentativasDe(os.id)).toHaveLength(1);
  });

  it("cliques em rajada, sequenciais: uma tentativa por intervalo, nunca mais", async () => {
    const os = await novaOS();
    const u = usuario();
    falhar();

    const rs: OpeningEmailOutcome[] = [];
    for (let i = 0; i < 30; i++)
      rs.push(await reenviar(os.id, u, em(i * 1000)));

    expect(contar(rs, "FAILED")).toBe(1); // só o primeiro; 29 segundos de cliques
    expect(contar(rs, "RATE_LIMITED")).toBe(29);
    expect(enviados()).toBe(1);
  });

  it("DUAS INSTÂNCIAS (cada uma com o seu cliente Prisma e o seu pool) dividem UM limite", async () => {
    // O limitador em memória de `lib/rate-limit.ts` daria uma cota a cada
    // instância. Aqui o estado vive no Postgres: quem chega por qualquer porta
    // enxerga as mesmas tentativas.
    const oss = [];
    for (let i = 0; i < 14; i++) oss.push(await novaOS());
    const u = usuario();

    const B = await carregarOutraInstancia({ novoCliente: true });
    try {
      // Instâncias de fato distintas: clientes (e pools) diferentes.
      expect(B.prisma).not.toBe(prisma);
      smtp.sendEmail.mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 30));
        return { success: true };
      });

      const rs = await Promise.all(
        oss.map((os, i) =>
          (i % 2 === 0 ? deliverOpeningEmail : B.deliver)(os.id, {
            trigger: "RESEND",
            requestedById: u,
          }),
        ),
      );

      expect(contar(rs, "SENT")).toBe(RESEND_LIMITS.perUser.max);
      expect(contar(rs, "RATE_LIMITED")).toBe(4);
      expect(enviados()).toBe(RESEND_LIMITS.perUser.max);
      // Nenhuma ficou de fora da disputa: cada instância recebeu 7 pedidos e
      // só 4 foram barrados no total, então as duas enviaram.
      expect(
        contar(
          rs.filter((_, i) => i % 2 === 0),
          "SENT",
        ),
      ).toBeGreaterThan(0);
      expect(
        contar(
          rs.filter((_, i) => i % 2 === 1),
          "SENT",
        ),
      ).toBeGreaterThan(0);
      // E as duas enxergam as mesmas tentativas gravadas.
      const doUsuario = {
        where: { requestedById: u, trigger: "RESEND" as const },
      };
      expect(await prisma.ticketEmailAttempt.count(doUsuario)).toBe(10);
      expect(await B.prisma.ticketEmailAttempt.count(doUsuario)).toBe(10);
    } finally {
      await B.prisma.$disconnect();
    }
  });

  it("o limite sobrevive a um 'restart': módulo recarregado, mesma contagem", async () => {
    const os = await novaOS();
    const u = usuario();
    falhar();
    await reenviar(os.id, u, T0);

    const recarregado = await carregarOutraInstancia({ novoCliente: false });
    const r = await recarregado.deliver(os.id, {
      trigger: "RESEND",
      requestedById: u,
      now: em(5_000),
    });

    expect(r).toMatchObject({ outcome: "RATE_LIMITED", reason: "COOLDOWN" });
    expect(enviados()).toBe(1);
  });
});

describe("a OS é preservada", () => {
  it("nem o reenvio, nem o bloqueio, nem a falha alteram o chamado", async () => {
    const os = await novaOS();
    const antes = await prisma.ticket.findUniqueOrThrow({
      where: { id: os.id },
    });
    const u = usuario();
    falhar();

    await reenviar(os.id, u, T0); // falha
    await reenviar(os.id, u, em(5_000)); // bloqueado
    vi.mocked(sendEmail).mockResolvedValue({ success: true });
    await reenviar(os.id, u, em(2 * MIN)); // entrega

    const depois = await prisma.ticket.findUniqueOrThrow({
      where: { id: os.id },
    });
    expect(depois).toEqual(antes);
    expect(depois.deletedAt).toBeNull();
  });

  it("OS inexistente ou apagada: NOT_FOUND, sem tentativa nem envio", async () => {
    expect((await reenviar("nao-existe", usuario())).outcome).toBe("NOT_FOUND");
    const os = await novaOS();
    await prisma.ticket.update({
      where: { id: os.id },
      data: { deletedAt: new Date() },
    });

    expect((await reenviar(os.id, usuario())).outcome).toBe("NOT_FOUND");

    expect(enviados()).toBe(0);
    expect(await tentativasDe(os.id)).toHaveLength(0);
  });
});

describe("o bloqueio é observável, sem vazar", () => {
  it("um reenvio barrado gera um aviso técnico com o motivo — sem destinatário, assunto nem segredo", async () => {
    const os = await novaOS();
    const u = usuario();
    falhar();
    await reenviar(os.id, u, T0);
    vi.mocked(logWarn).mockClear();

    await reenviar(os.id, u, em(1000));

    expect(logWarn).toHaveBeenCalledTimes(1);
    const registrado = vi.mocked(logWarn).mock.calls[0][0];
    expect(registrado).toMatchObject({
      action: "reenvio-limitado",
      userId: u,
      metadata: { ticketId: os.id, reason: "COOLDOWN" },
    });
    const texto = JSON.stringify(registrado);
    expect(texto).not.toContain(CONFIGURADO);
    expect(texto).not.toContain("solicitante.secreto");
    expect(texto).not.toContain(SEGREDO);
  });
});
