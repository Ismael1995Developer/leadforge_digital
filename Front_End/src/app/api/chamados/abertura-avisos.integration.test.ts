/**
 * Abertura da OS → aviso à equipe (e-mail + sino) → falha de SMTP → reenvio,
 * pela rota PÚBLICA de verdade, contra o Postgres de teste.
 *
 * É a costura entre as peças. Cada uma tem a sua suíte (`opening-email`,
 * `notifications`, as rotas de configuração e de reenvio); o que nenhuma delas
 * cobre sozinha é que, ao abrir uma OS de verdade, o e-mail sai UMA vez, o sino
 * toca, e uma falha de SMTP deixa a OS intacta e o registro pronto para reenvio.
 *
 * O SMTP é simulado com o contrato REAL do `sendEmail`: nunca lança, devolve
 * `{ success: false }`.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- chamados/abertura-avisos
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn() };
});

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { deliverOpeningEmail } from "@backend/lib/tickets/opening-email";
import { POST as abrirTicket } from "./route";

const TENANT = "leadforge";
const SPACE = "myfamily";
const CONFIGURADO = "atendimento@equipe.test";
const SOLICITANTE = "joana.solicitante@cliente.test";

const tickets: string[] = [];
const equipe: string[] = [];
let ipSeq = 0;
/** IP válido e único por chamada (IPv6 de documentação; o contador passa de 255). */
const ipDoTeste = () => `2001:db8::${ipSeq.toString(16)}`;

function abertura(assunto: string) {
  // IP diferente por chamada: o rate limit (5/min por IP) não é o assunto.
  ipSeq += 1;
  return abrirTicket(
    new NextRequest("http://localhost/api/chamados", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": ipDoTeste(),
      },
      body: JSON.stringify({
        space: SPACE,
        type: "suporte",
        category: "site_b2b",
        subject: assunto,
        requesterName: "Joana da Silva",
        requesterEmail: SOLICITANTE,
        priority: "HIGH",
        consent: true,
      }),
    }),
  );
}

const linha = (ticketId: string) =>
  prisma.ticketEmailDelivery.findUnique({
    where: { ticketId_kind: { ticketId, kind: "OPENING" } },
  });

/** Só o sino dos usuários DESTE teste — o banco pode ter outros. */
const doSino = async (ticketId: string) =>
  (
    await prisma.notification.findMany({
      where: { entityType: "ticket", entityId: ticketId },
    })
  ).filter((n) => equipe.includes(n.userId));

beforeEach(async () => {
  ipSeq += 100;
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true });

  await prisma.tenant.upsert({
    where: { id: TENANT },
    create: { id: TENANT, slug: TENANT, name: TENANT },
    update: {},
  });
  await prisma.ticketNotificationConfig.upsert({
    where: { tenantId_space: { tenantId: TENANT, space: SPACE } },
    create: { tenantId: TENANT, space: SPACE, newTicketEmail: CONFIGURADO },
    update: { newTicketEmail: CONFIGURADO },
  });
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Equipe",
      role: "colaborador",
      spaces: [SPACE],
    },
  });
  equipe.push(u.id);
  await prisma.tenantMembership.create({
    data: { tenantId: TENANT, userId: u.id, role: "admin", active: true },
  });
});

afterEach(async () => {
  const t = tickets.splice(0);
  if (t.length) {
    await prisma.ticketEmailDelivery.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.notification.deleteMany({
      where: { entityType: "ticket", entityId: { in: t } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.task.deleteMany({ where: { ticketId: { in: t } } });
    await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  }
  await prisma.user.deleteMany({ where: { id: { in: equipe.splice(0) } } });
  await prisma.ticketNotificationConfig.deleteMany({
    where: { tenantId: TENANT, space: SPACE },
  });
});

describe("abrir a OS avisa a equipe", () => {
  it("UM e-mail ao endereço cadastrado (nunca ao solicitante) e uma notificação no sino", async () => {
    const res = await abertura("Relatório não abre no fechamento");
    expect(res.status).toBe(200);
    const body = await res.json();
    tickets.push(body.ticket.id);

    // E-mail: um só.
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const enviado = vi.mocked(sendEmail).mock.calls[0][0];
    expect(enviado.to).toEqual([CONFIGURADO]);
    expect(enviado.to).not.toContain(SOLICITANTE);
    expect(String(enviado.html)).toContain(body.ticket.protocol);
    expect(String(enviado.html)).toContain(
      `/dashboard/tickets?ticketId=${body.ticket.id}`,
    );
    expect((await linha(body.ticket.id))?.status).toBe("SENT");

    // Sino: persistente, não lida, com o destino da OS.
    const n = await doSino(body.ticket.id);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({
      type: "ticket.created",
      entityType: "ticket",
      entityId: body.ticket.id,
      readAt: null,
      space: SPACE,
    });
    expect(n[0].title).toContain(body.ticket.protocol);
  });

  it("a resposta pública não carrega nada do aviso", async () => {
    const res = await abertura("Impressora parou");
    const texto = JSON.stringify(await res.json());
    const ticketId = JSON.parse(texto).ticket.id;
    tickets.push(ticketId);

    expect(texto).not.toContain(CONFIGURADO);
    expect(texto).not.toMatch(/notifica|delivery|smtp/i);
  });
});

describe("SMTP recusando", () => {
  it("a OS é preservada, a falha é registrada e o sino avisa do mesmo jeito", async () => {
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error: "Invalid login: 535 authentication failed for smtp.hostinger.com",
    });

    const res = await abertura("Impressora parou");

    // A pessoa recebe o código do mesmo jeito.
    expect(res.status).toBe(200);
    const body = await res.json();
    tickets.push(body.ticket.id);
    expect(body.ticket.protocol).toMatch(/^OS-\d{4}-\d{6}$/);
    expect(
      await prisma.ticket.findUnique({ where: { id: body.ticket.id } }),
    ).not.toBeNull();

    const registro = await linha(body.ticket.id);
    expect(registro?.status).toBe("FAILED");
    expect(registro?.attempts).toBe(1);
    // Só a categoria; nunca o erro cru do SMTP.
    expect(registro?.lastError).not.toMatch(/hostinger|535|Invalid login/i);
    // O sino não depende do SMTP.
    expect(await doSino(body.ticket.id)).toHaveLength(1);
    // E o erro cru não vaza na resposta pública.
    expect(JSON.stringify(body)).not.toMatch(/hostinger|535|Invalid login/i);
  });

  it("SMTP que LANÇA (transporte quebrado) também não derruba a abertura", async () => {
    vi.mocked(sendEmail).mockRejectedValue(new Error("ECONNREFUSED"));

    const res = await abertura("Impressora parou");

    expect(res.status).toBe(200);
    const body = await res.json();
    tickets.push(body.ticket.id);
    expect((await linha(body.ticket.id))?.status).toBe("FAILED");
  });
});

describe("reenvio depois da falha", () => {
  it("entrega UMA vez, e reenviar de novo não duplica — nem o e-mail nem o sino", async () => {
    vi.mocked(sendEmail).mockResolvedValueOnce({
      success: false,
      error: "ETIMEDOUT",
    });
    const res = await abertura("Impressora parou");
    const body = await res.json();
    tickets.push(body.ticket.id);
    expect((await linha(body.ticket.id))?.status).toBe("FAILED");

    expect(
      (await deliverOpeningEmail(body.ticket.id, { trigger: "CREATE" }))
        .outcome,
    ).toBe("SENT");
    expect(
      (await deliverOpeningEmail(body.ticket.id, { trigger: "CREATE" }))
        .outcome,
    ).toBe("ALREADY_SENT");

    // A que falhou + a que entregou. Nenhuma a mais.
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect((await linha(body.ticket.id))?.status).toBe("SENT");
    // O sino não é reemitido pelo reenvio do e-mail.
    expect(await doSino(body.ticket.id)).toHaveLength(1);
  });
});

describe("concorrência e recusas", () => {
  it("duas aberturas simultâneas: duas OS, cada uma com o SEU aviso", async () => {
    const [a, b] = await Promise.all([abertura("OS A"), abertura("OS B")]);
    const ba = await a.json();
    const bb = await b.json();
    tickets.push(ba.ticket.id, bb.ticket.id);

    expect(ba.ticket.protocol).not.toBe(bb.ticket.protocol);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect((await linha(ba.ticket.id))?.status).toBe("SENT");
    expect((await linha(bb.ticket.id))?.status).toBe("SENT");
    expect(await doSino(ba.ticket.id)).toHaveLength(1);
    expect(await doSino(bb.ticket.id)).toHaveLength(1);
  });

  it("dado inválido não cria OS e não avisa ninguém", async () => {
    ipSeq += 1;
    const antes = await prisma.ticket.count();

    const res = await abrirTicket(
      new NextRequest("http://localhost/api/chamados", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": ipDoTeste(),
        },
        body: JSON.stringify({ space: SPACE }),
      }),
    );

    expect(res.status).toBe(400);
    expect(await prisma.ticket.count()).toBe(antes);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("sem consentimento não cria OS e não avisa ninguém", async () => {
    const antes = await prisma.ticket.count();
    ipSeq += 1;

    const res = await abrirTicket(
      new NextRequest("http://localhost/api/chamados", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": ipDoTeste(),
        },
        body: JSON.stringify({
          space: SPACE,
          type: "suporte",
          requesterName: "Joana",
          requesterEmail: SOLICITANTE,
          consent: false,
        }),
      }),
    );

    expect(res.status).toBe(400);
    expect(await prisma.ticket.count()).toBe(antes);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
