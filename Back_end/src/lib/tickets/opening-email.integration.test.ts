/**
 * O aviso de "nova OS" à equipe, contra o Postgres real.
 *
 * O SMTP é simulado, mas com o contrato REAL do `sendEmail`: ele NUNCA lança,
 * devolve `{ success: false }`. Um mock que só rejeita esconderia justamente o
 * bug que este módulo existe para consertar (tratar "não lançou" como
 * "enviou").
 *
 * O que só aparece com banco:
 *
 * - o e-mail sai UMA vez, e nenhuma depois de `SENT` — inclusive sob
 *   concorrência real (`Promise.all`);
 * - a falha é gravada (categoria, nunca o erro cru) e a OS é preservada;
 * - o reenvio funciona depois da falha e nunca duplica depois do sucesso;
 * - a reserva expira, então uma queda no meio do envio não trava a OS;
 * - cada tenant usa a SUA configuração.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/opening-email.integration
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
  CLAIM_LEASE_MS,
  NO_RECIPIENT_MESSAGE,
  deliverOpeningEmail,
} from "./opening-email";
import { saveTicketNotificationConfig } from "./notification-config";
import type { PublicTicketInput } from "./validation";

const SPACE = "myfamily";
const TENANT_A = "leadforge";
const TENANT_B = `outro-${randomUUID().slice(0, 8)}`;
const CONFIGURADO = "atendimento@equipe.test";
const SOLICITANTE = "solicitante.secreto@cliente.test";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));

const ticketIds: string[] = [];
const taskIds: string[] = [];

async function novaOS(over: Partial<PublicTicketInput> = {}) {
  const { ticket } = await createTicket({
    space: SPACE,
    type: "suporte",
    category: "site_b2b",
    subject: "Relatório não abre no fechamento do mês",
    requesterName: "Joana da Silva",
    requesterEmail: SOLICITANTE,
    priority: "HIGH",
    consent: true,
    ...over,
  } as PublicTicketInput);
  ticketIds.push(ticket.id);
  if (ticket.taskId) taskIds.push(ticket.taskId);
  return ticket;
}

/** OS montada direto, para casos que exigem outro tenant ou outro espaço. */
let seq = 900_000;
async function osDireta(opts: { tenantId: string; space: string }) {
  seq += 1;
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: opts.tenantId,
      space: opts.space,
      number: seq,
      code: `XX-${seq}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@cliente.test`,
    },
  });
  ticketIds.push(ticket.id);
  return ticket;
}

const enviados = () => vi.mocked(sendEmail).mock.calls.map((c) => c[0]);
const linha = (ticketId: string) =>
  prisma.ticketEmailDelivery.findUnique({
    where: { ticketId_kind: { ticketId, kind: "OPENING" } },
  });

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
});

afterEach(async () => {
  vi.unstubAllEnvs();
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  if (t.length) {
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
  await prisma.ticketNotificationConfig.deleteMany({
    where: { tenantId: { in: [TENANT_A, TENANT_B] } },
  });
  await prisma.tenant.deleteMany({ where: { id: TENANT_B } });
});

describe("abertura da OS — o e-mail", () => {
  it("sai uma vez, para o e-mail cadastrado, e o desfecho fica gravado", async () => {
    const os = await novaOS();

    const r = await deliverOpeningEmail(os.id, { trigger: "CREATE" });

    expect(r).toEqual({ outcome: "SENT" });
    expect(enviados()).toHaveLength(1);
    expect(enviados()[0].to).toEqual([CONFIGURADO]);

    const row = await linha(os.id);
    expect(row?.status).toBe("SENT");
    expect(row?.attempts).toBe(1);
    expect(row?.sentAt).not.toBeNull();
    expect(row?.lastError).toBeNull();
    expect(row?.claimedAt).toBeNull(); // a reserva foi devolvida
  });

  it("traz protocolo, título, categoria, prioridade informada, data e link", async () => {
    const os = await novaOS();
    await deliverOpeningEmail(os.id, { trigger: "CREATE" });

    const { html, subject } = enviados()[0];
    const corpo = String(html);

    // Protocolo (a OS), não só o código interno.
    expect(os.protocol).toMatch(/^OS-\d{4}-\d{6}$/);
    expect(corpo).toContain(os.protocol as string);
    expect(subject).toContain(os.protocol as string);
    // Título.
    expect(corpo).toContain("Relatório não abre no fechamento do mês");
    // Categoria.
    expect(corpo).toContain("Site B2B");
    // Prioridade INFORMADA (pelo solicitante), no assunto e no corpo.
    expect(corpo).toMatch(/Prioridade informada/);
    expect(subject).toMatch(/\(Alta\)/);
    // Data e hora de abertura.
    expect(corpo).toContain("Aberto em");
    expect(corpo).toMatch(/\d{2}\/\d{2}\/\d{2,4}/);
    // Link seguro: rota do painel (exige login) com o id — e só isso.
    expect(corpo).toContain(`/dashboard/tickets?ticketId=${os.id}`);
    expect(corpo).toContain("Abrir a triagem no painel");
  });

  it("o link é do painel autenticado: sem token de aprovação, sem dado do solicitante", async () => {
    const os = await novaOS();
    await deliverOpeningEmail(os.id, { trigger: "CREATE" });

    const corpo = String(enviados()[0].html);
    const links = [...corpo.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(0);
    for (const href of links) {
      expect(href).toMatch(/^https:\/\//);
      expect(href).not.toMatch(/aprovacao/i);
      expect(href).not.toMatch(/[?&]t=/);
      expect(href).not.toMatch(/[a-f0-9]{64}/); // formato de token
      expect(href).not.toContain(encodeURIComponent(SOLICITANTE));
      expect(href).not.toContain("solicitante.secreto");
    }
    expect(corpo).not.toMatch(/[a-f0-9]{64}/);
  });

  it("NUNCA é enviado ao solicitante — ele só é o replyTo", async () => {
    const os = await novaOS();
    await deliverOpeningEmail(os.id, { trigger: "CREATE" });

    const { to, replyTo, cc, bcc } = enviados()[0];
    const todos = [to, cc, bcc].flat().filter(Boolean);
    expect(todos).not.toContain(SOLICITANTE);
    // Responder ao aviso responde ao solicitante: a conveniência de sempre.
    expect(replyTo).toBe(SOLICITANTE);
  });

  it("texto livre do solicitante nunca vira HTML", async () => {
    const os = await novaOS({
      subject: '<script>alert(1)</script> "x"',
    });
    await deliverOpeningEmail(os.id, { trigger: "CREATE" });

    const corpo = String(enviados()[0].html);
    expect(corpo).not.toContain("<script>");
    expect(corpo).toContain("&lt;script&gt;");
  });
});

describe("idempotência — nunca duplica", () => {
  it("chamar de novo depois do sucesso não envia nada", async () => {
    const os = await novaOS();

    expect(
      (await deliverOpeningEmail(os.id, { trigger: "CREATE" })).outcome,
    ).toBe("SENT");
    expect(
      (await deliverOpeningEmail(os.id, { trigger: "CREATE" })).outcome,
    ).toBe("ALREADY_SENT");
    expect(
      (await deliverOpeningEmail(os.id, { trigger: "CREATE" })).outcome,
    ).toBe("ALREADY_SENT");

    expect(enviados()).toHaveLength(1);
    expect((await linha(os.id))?.attempts).toBe(1);
  });

  it("sob concorrência real, no máximo UM e-mail sai", async () => {
    const os = await novaOS();
    // SMTP lento: dá tempo de todas as chamadas chegarem à reserva.
    vi.mocked(sendEmail).mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 120));
      return { success: true };
    });

    const resultados = await Promise.all(
      Array.from({ length: 6 }, () =>
        deliverOpeningEmail(os.id, { trigger: "CREATE" }),
      ),
    );

    expect(enviados()).toHaveLength(1);
    const desfechos = resultados.map((r) => r.outcome);
    expect(desfechos.filter((o) => o === "SENT")).toHaveLength(1);
    // As demais recuam sem enviar: ou o envio ainda corria, ou já terminara.
    for (const o of desfechos.filter((o) => o !== "SENT")) {
      expect(["IN_PROGRESS", "ALREADY_SENT"]).toContain(o);
    }
    expect((await linha(os.id))?.status).toBe("SENT");
    expect((await linha(os.id))?.attempts).toBe(1);
  });

  it("uma linha por chamado, mesmo com várias chamadas", async () => {
    const os = await novaOS();
    await Promise.all([
      deliverOpeningEmail(os.id, { trigger: "CREATE" }),
      deliverOpeningEmail(os.id, { trigger: "CREATE" }),
      deliverOpeningEmail(os.id, { trigger: "CREATE" }),
    ]);
    expect(
      await prisma.ticketEmailDelivery.count({ where: { ticketId: os.id } }),
    ).toBe(1);
  });
});

describe("falha do SMTP", () => {
  it("`success: false` (o formato REAL) é falha — a OS é preservada e o erro registrado", async () => {
    const os = await novaOS();
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error:
        "Invalid login: 535 5.7.8 authentication failed for smtp.hostinger.com",
    });

    const r = await deliverOpeningEmail(os.id, { trigger: "CREATE" });

    expect(r.outcome).toBe("FAILED");
    // A OS continua ali, intacta.
    expect(
      await prisma.ticket.findUnique({ where: { id: os.id } }),
    ).not.toBeNull();

    const row = await linha(os.id);
    expect(row?.status).toBe("FAILED");
    expect(row?.attempts).toBe(1);
    expect(row?.sentAt).toBeNull();
    expect(row?.claimedAt).toBeNull(); // devolvida, para permitir o reenvio
    // O que fica gravado é a CATEGORIA acionável — nunca o erro cru, que traz
    // host e usuário do SMTP.
    expect(row?.lastError).toMatch(/credenciais/i);
    expect(row?.lastError).not.toMatch(/hostinger|535|Invalid login/i);
  });

  it("exceção do transporte também é falha, não erro para quem chamou", async () => {
    const os = await novaOS();
    vi.mocked(sendEmail).mockRejectedValue(
      new Error("ECONNREFUSED 127.0.0.1:465"),
    );

    const r = await deliverOpeningEmail(os.id, { trigger: "CREATE" });

    expect(r.outcome).toBe("FAILED");
    expect((await linha(os.id))?.lastError).not.toMatch(/127\.0\.0\.1/);
  });

  it("resultado vazio do sender (contrato quebrado) NÃO conta como enviado", async () => {
    const os = await novaOS();
    vi.mocked(sendEmail).mockResolvedValue(undefined as never);

    expect(
      (await deliverOpeningEmail(os.id, { trigger: "CREATE" })).outcome,
    ).toBe("FAILED");
    expect((await linha(os.id))?.status).toBe("FAILED");
  });

  it("registra a falha no log SEM destinatário, assunto, solicitante nem erro cru", async () => {
    const os = await novaOS();
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error: "535 authentication failed for usuario@smtp.hostinger.com",
    });

    await deliverOpeningEmail(os.id, { trigger: "CREATE" });

    expect(logWarn).toHaveBeenCalledTimes(1);
    const registrado = JSON.stringify(vi.mocked(logWarn).mock.calls[0][0]);
    expect(registrado).not.toContain(CONFIGURADO);
    expect(registrado).not.toContain(SOLICITANTE);
    expect(registrado).not.toContain("Relatório não abre");
    expect(registrado).not.toMatch(/hostinger|535|authentication/i);
    expect(registrado).toContain(os.id); // o suficiente para investigar
  });
});

describe("reenvio", () => {
  it("depois da falha, reenviar entrega — e depois disso nunca mais duplica", async () => {
    const os = await novaOS();
    vi.mocked(sendEmail).mockResolvedValueOnce({
      success: false,
      error: "ETIMEDOUT",
    });

    expect(
      (await deliverOpeningEmail(os.id, { trigger: "CREATE" })).outcome,
    ).toBe("FAILED");
    expect(
      (await deliverOpeningEmail(os.id, { trigger: "CREATE" })).outcome,
    ).toBe("SENT");
    expect(
      (await deliverOpeningEmail(os.id, { trigger: "CREATE" })).outcome,
    ).toBe("ALREADY_SENT");

    expect(enviados()).toHaveLength(2); // a tentativa que falhou + a que saiu
    const row = await linha(os.id);
    expect(row?.status).toBe("SENT");
    expect(row?.attempts).toBe(2);
    expect(row?.lastError).toBeNull(); // o erro antigo não fica "grudado"
  });

  it("dois reenvios simultâneos depois da falha: um e-mail só", async () => {
    const os = await novaOS();
    vi.mocked(sendEmail).mockResolvedValueOnce({
      success: false,
      error: "ETIMEDOUT",
    });
    await deliverOpeningEmail(os.id, { trigger: "CREATE" });

    vi.mocked(sendEmail).mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 100));
      return { success: true };
    });
    const [a, b] = await Promise.all([
      deliverOpeningEmail(os.id, { trigger: "CREATE" }),
      deliverOpeningEmail(os.id, { trigger: "CREATE" }),
    ]);

    // 1 da falha original + 1 do reenvio vencedor.
    expect(enviados()).toHaveLength(2);
    expect([a.outcome, b.outcome].filter((o) => o === "SENT")).toHaveLength(1);
  });
});

describe("sem destinatário", () => {
  it("fica SKIPPED com o motivo — e reenviar depois de cadastrar o e-mail funciona", async () => {
    // Espaço sem padrão no código e sem SMTP: não há ninguém a quem avisar.
    vi.stubEnv("SMTP_USER", "");
    vi.stubEnv("SMTP_PASS", "");
    vi.stubEnv("EMAIL_USER", "");
    vi.stubEnv("EMAIL_PASSWORD", "");
    const os = await osDireta({ tenantId: TENANT_A, space: "marketing" });

    const r = await deliverOpeningEmail(os.id, { trigger: "CREATE" });

    expect(r).toEqual({ outcome: "SKIPPED", message: NO_RECIPIENT_MESSAGE });
    expect(enviados()).toHaveLength(0);
    const row = await linha(os.id);
    expect(row?.status).toBe("SKIPPED");
    expect(row?.lastError).toBe(NO_RECIPIENT_MESSAGE);
    expect(row?.attempts).toBe(0); // não houve tentativa de envio

    // A equipe cadastra o e-mail; o reenvio agora vai.
    await saveTicketNotificationConfig(TENANT_A, "marketing", {
      newTicketEmail: "novo@equipe.test",
    });
    try {
      expect(
        (await deliverOpeningEmail(os.id, { trigger: "CREATE" })).outcome,
      ).toBe("SENT");
      expect(enviados()[0].to).toEqual(["novo@equipe.test"]);
    } finally {
      await prisma.ticketNotificationConfig.deleteMany({
        where: { tenantId: TENANT_A, space: "marketing" },
      });
    }
  });
});

describe("a reserva expira — uma queda não trava a OS", () => {
  it("reserva RECENTE bloqueia: outro envio está em curso", async () => {
    const os = await novaOS();
    await prisma.ticketEmailDelivery.create({
      data: { ticketId: os.id, kind: "OPENING", claimedAt: new Date() },
    });

    expect(
      (await deliverOpeningEmail(os.id, { trigger: "CREATE" })).outcome,
    ).toBe("IN_PROGRESS");
    expect(enviados()).toHaveLength(0);
  });

  it("reserva VENCIDA (processo caiu no meio) é retomada", async () => {
    const os = await novaOS();
    await prisma.ticketEmailDelivery.create({
      data: {
        ticketId: os.id,
        kind: "OPENING",
        claimedAt: new Date(Date.now() - CLAIM_LEASE_MS - 5_000),
      },
    });

    expect(
      (await deliverOpeningEmail(os.id, { trigger: "CREATE" })).outcome,
    ).toBe("SENT");
    expect(enviados()).toHaveLength(1);
  });

  it("`SENT` é terminal mesmo com a reserva vencida", async () => {
    const os = await novaOS();
    await prisma.ticketEmailDelivery.create({
      data: {
        ticketId: os.id,
        kind: "OPENING",
        status: "SENT",
        sentAt: new Date(),
        claimedAt: new Date(Date.now() - CLAIM_LEASE_MS * 10),
      },
    });

    expect(
      (await deliverOpeningEmail(os.id, { trigger: "CREATE" })).outcome,
    ).toBe("ALREADY_SENT");
    expect(enviados()).toHaveLength(0);
  });
});

describe("isolamento", () => {
  it("cada tenant usa a SUA configuração de destinatário", async () => {
    await saveTicketNotificationConfig(TENANT_B, SPACE, {
      newTicketEmail: "equipe-b@outro-tenant.test",
    });
    const osA = await osDireta({ tenantId: TENANT_A, space: SPACE });
    const osB = await osDireta({ tenantId: TENANT_B, space: SPACE });

    await deliverOpeningEmail(osA.id, { trigger: "CREATE" });
    await deliverOpeningEmail(osB.id, { trigger: "CREATE" });

    const [paraA, paraB] = enviados();
    expect(paraA.to).toEqual([CONFIGURADO]);
    expect(paraB.to).toEqual(["equipe-b@outro-tenant.test"]);
    // Nem um chamado vaza para a caixa do outro tenant.
    expect(paraA.to).not.toContain("equipe-b@outro-tenant.test");
    expect(paraB.to).not.toContain(CONFIGURADO);
  });

  it("tenant SEM cadastro próprio: SKIPPED e NADA é enviado — nem à plataforma, nem a outro tenant", async () => {
    // Chamado de um cliente que ainda não cadastrou o e-mail da equipe. Cair
    // no endereço fixo do espaço (`notifyEmails`) ou no remetente global do
    // SMTP mandaria protocolo, título e descrição à caixa de OUTRA organização.
    vi.stubEnv("SMTP_USER", "remetente-da-plataforma@smtp.test");
    vi.stubEnv("SMTP_PASS", "nao-e-senha-real");
    await saveTicketNotificationConfig(TENANT_A, SPACE, {
      newTicketEmail: "equipe-a@tenant-a.test",
    });
    const osB = await osDireta({ tenantId: TENANT_B, space: SPACE });

    const r = await deliverOpeningEmail(osB.id, { trigger: "CREATE" });

    expect(r).toEqual({ outcome: "SKIPPED", message: NO_RECIPIENT_MESSAGE });
    expect(enviados()).toHaveLength(0);
    const row = await linha(osB.id);
    expect(row?.status).toBe("SKIPPED");
    expect(row?.attempts).toBe(0);
    expect(row?.lastError).toBe(NO_RECIPIENT_MESSAGE);
  });

  it("o dono do tenant cadastra o e-mail e o reenvio entrega SÓ para ele", async () => {
    const osB = await osDireta({ tenantId: TENANT_B, space: SPACE });
    expect(
      (await deliverOpeningEmail(osB.id, { trigger: "CREATE" })).outcome,
    ).toBe("SKIPPED");

    await saveTicketNotificationConfig(TENANT_B, SPACE, {
      newTicketEmail: "equipe@tenant-b.test",
    });
    const r = await deliverOpeningEmail(osB.id, { trigger: "CREATE" });

    expect(r.outcome).toBe("SENT");
    expect(enviados()).toHaveLength(1);
    expect(enviados()[0].to).toEqual(["equipe@tenant-b.test"]);
    expect(enviados()[0].to).not.toContain(CONFIGURADO);
  });

  it("OS inexistente ou apagada: NOT_FOUND, sem enviar nem criar linha", async () => {
    expect(
      (await deliverOpeningEmail("nao-existe", { trigger: "CREATE" })).outcome,
    ).toBe("NOT_FOUND");

    const os = await novaOS();
    await prisma.ticket.update({
      where: { id: os.id },
      data: { deletedAt: new Date() },
    });
    expect(
      (await deliverOpeningEmail(os.id, { trigger: "CREATE" })).outcome,
    ).toBe("NOT_FOUND");

    expect(enviados()).toHaveLength(0);
    expect(await linha(os.id)).toBeNull();
  });
});
