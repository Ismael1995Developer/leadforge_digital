/**
 * Rotas dos avisos de abertura, contra Postgres real:
 *
 *   GET/PUT /api/painel/tickets/avisos            — para onde vai o aviso
 *   POST    /api/painel/tickets/:id/reenviar-abertura
 *
 * Só a SESSÃO e o SMTP são simulados; guards, repositórios e banco são os de
 * verdade. O SMTP segue o contrato real do `sendEmail`: nunca lança, devolve
 * `{ success: false }`.
 *
 * O que se prova aqui:
 *
 * - configuração: só dono da conta ou Master; admin operacional e colaborador
 *   não passam; e só do tenant dos Tickets (`leadforge`, nesta fase
 *   single-tenant): o dono de OUTRO tenant, e o Master apontado para outro, são
 *   recusados e nada é gravado; o cookie de tenant de quem não é Master é
 *   ignorado;
 * - reenvio: só admin, só do espaço ativo, nunca duplica, e o erro cru do
 *   SMTP jamais chega à resposta.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/avisos-abertura.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const cookieStore: Record<string, string> = {};
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore[name] ? { name, value: cookieStore[name] } : undefined,
    set: (name: string, value: string) => {
      cookieStore[name] = value;
    },
  }),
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

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import { sendEmail } from "@backend/lib/email/sender";
import { createTicket } from "@backend/lib/tickets/repository";
import {
  CLAIM_LEASE_MS,
  deliverOpeningEmail,
} from "@backend/lib/tickets/opening-email";
import type { PublicTicketInput } from "@backend/lib/tickets/validation";
import { GET as getAvisos, PUT as putAvisos } from "./avisos/route";
import { POST as reenviar } from "./[id]/reenviar-abertura/route";

const SPACE = "myfamily";
const sufixo = randomUUID().slice(0, 8);
// T1 é o tenant dos Tickets (ver `tickets/scope.ts`): já existe, e o teste NÃO o
// cria nem o apaga. T2 é "outro tenant", sintético.
const T1 = "leadforge";
const T2 = `aviso-b-${sufixo}`;
const CONFIGURADO = "atendimento@equipe.test";

const criados = {
  users: [] as string[],
  tenants: [] as string[],
  tickets: [] as string[],
  tasks: [] as string[],
};

async function tenant(id: string) {
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  criados.tenants.push(id);
}

async function usuario(opts: {
  role?: string;
  master?: boolean;
  owner?: boolean;
  tenantId?: string;
}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Teste",
      role: opts.role ?? "colaborador",
      isMasterAdmin: opts.master ?? false,
      spaces: [SPACE],
    },
  });
  criados.users.push(user.id);
  await prisma.tenantMembership.create({
    data: {
      tenantId: opts.tenantId ?? T1,
      userId: user.id,
      role: opts.owner ? "owner" : "member",
      active: true,
    },
  });
  return user;
}

function sessao(
  user: { id: string; role: string } | null,
  tenantClaim: string = T1,
) {
  vi.mocked(auth).mockResolvedValue(
    (user
      ? {
          user: {
            id: user.id,
            role: user.role,
            name: "Teste",
            tenantId: tenantClaim,
          },
        }
      : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const req = (method: string, body?: unknown) =>
  new NextRequest("http://localhost/api/painel/tickets/avisos", {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const configDe = (tenantId: string) =>
  prisma.ticketNotificationConfig.findUnique({
    where: { tenantId_space: { tenantId, space: SPACE } },
  });

beforeEach(async () => {
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true });
  await tenant(T2);
});

afterEach(async () => {
  const t = criados.tickets.splice(0);
  const k = criados.tasks.splice(0);
  if (t.length) {
    await prisma.ticketEmailDelivery.deleteMany({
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
  await prisma.ticketNotificationConfig.deleteMany({
    where: { tenantId: { in: [...criados.tenants, T1] } },
  });
  await prisma.user.deleteMany({ where: { id: { in: criados.users } } });
  await prisma.tenant.deleteMany({ where: { id: { in: criados.tenants } } });
  criados.users = [];
  criados.tenants = [];
});

describe("configuração — quem pode", () => {
  it("sem sessão: 401 no GET e no PUT, e nada gravado", async () => {
    sessao(null);
    expect((await getAvisos()).status).toBe(401);
    expect(
      (await putAvisos(req("PUT", { newTicketEmail: CONFIGURADO }))).status,
    ).toBe(401);
    expect(await configDe(T1)).toBeNull();
  });

  it("colaborador: 403 no GET e no PUT, e nada gravado", async () => {
    const u = await usuario({ role: "colaborador" });
    sessao(u);
    expect((await getAvisos()).status).toBe(403);
    expect(
      (await putAvisos(req("PUT", { newTicketEmail: CONFIGURADO }))).status,
    ).toBe(403);
    expect(await configDe(T1)).toBeNull();
  });

  it("administrador OPERACIONAL (não é o dono): 403 — configurar é da conta", async () => {
    // Ser admin do painel não faz ninguém dono da conta.
    const u = await usuario({ role: "admin", owner: false });
    sessao(u);
    expect((await getAvisos()).status).toBe(403);
    const res = await putAvisos(req("PUT", { newTicketEmail: CONFIGURADO }));
    expect(res.status).toBe(403);
    expect(await configDe(T1)).toBeNull();
  });

  it("dono da conta: lê e grava", async () => {
    const dono = await usuario({ role: "admin", owner: true });
    sessao(dono);

    const vazio = await getAvisos();
    expect(vazio.status).toBe(200);
    expect(await vazio.json()).toEqual({ newTicketEmail: null });

    const res = await putAvisos(
      req("PUT", { newTicketEmail: "  Atendimento@Equipe.Test " }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      newTicketEmail: "atendimento@equipe.test",
    });

    const gravado = await configDe(T1);
    expect(gravado?.newTicketEmail).toBe("atendimento@equipe.test");
    expect(gravado?.updatedById).toBe(dono.id);
    expect(await (await getAvisos()).json()).toEqual({
      newTicketEmail: "atendimento@equipe.test",
    });
  });

  it("Master também passa", async () => {
    const master = await usuario({ role: "admin", master: true });
    sessao(master);
    expect(
      (await putAvisos(req("PUT", { newTicketEmail: CONFIGURADO }))).status,
    ).toBe(200);
    expect((await configDe(T1))?.newTicketEmail).toBe(CONFIGURADO);
  });

  it("espaço sem módulo de chamados: 400, nada gravado", async () => {
    const dono = await usuario({ role: "admin", owner: true });
    sessao(dono);
    vi.mocked(getActiveSpaceId).mockResolvedValue(
      "espaco-sem-chamados" as never,
    );
    const res = await putAvisos(req("PUT", { newTicketEmail: CONFIGURADO }));
    expect(res.status).toBe(400);
    expect(
      await prisma.ticketNotificationConfig.count({ where: { tenantId: T1 } }),
    ).toBe(0);
  });
});

describe("configuração — validação", () => {
  it.each([
    ["lista de endereços", "a@x.com, b@y.com"],
    ["ponto e vírgula", "a@x.com;b@y.com"],
    ["quebra de linha (injeção de cabeçalho)", "a@x.com\nBcc: v@y.com"],
    ["sem arroba", "isso-nao-e-email"],
  ])("recusa %s com 400 e não grava", async (_nome, valor) => {
    const dono = await usuario({ role: "admin", owner: true });
    sessao(dono);

    const res = await putAvisos(req("PUT", { newTicketEmail: valor }));

    expect(res.status).toBe(400);
    expect(await configDe(T1)).toBeNull();
  });

  it("corpo malformado: 400", async () => {
    const dono = await usuario({ role: "admin", owner: true });
    sessao(dono);
    const res = await putAvisos(req("PUT", { newTicketEmail: 12345 }));
    expect(res.status).toBe(400);
  });

  it("vazio ou null LIMPA — volta ao padrão do espaço", async () => {
    const dono = await usuario({ role: "admin", owner: true });
    sessao(dono);
    await putAvisos(req("PUT", { newTicketEmail: CONFIGURADO }));

    const res = await putAvisos(req("PUT", { newTicketEmail: "" }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ newTicketEmail: null });
    expect((await configDe(T1))?.newTicketEmail).toBeNull();
  });
});

describe("configuração — só o tenant dos Tickets (single-tenant nesta fase)", () => {
  it("o dono de OUTRO tenant: 403 no GET e no PUT, e nada é gravado em lugar nenhum", async () => {
    const donoA = await usuario({ role: "admin", owner: true, tenantId: T1 });
    sessao(donoA, T1);
    await putAvisos(req("PUT", { newTicketEmail: "so-do-a@equipe.test" }));

    const donoB = await usuario({ role: "admin", owner: true, tenantId: T2 });
    sessao(donoB, T2);
    const lendo = await getAvisos();
    const gravando = await putAvisos(
      req("PUT", { newTicketEmail: "so-do-b@equipe.test" }),
    );

    expect([lendo.status, gravando.status]).toEqual([403, 403]);
    expect((await configDe(T1))?.newTicketEmail).toBe("so-do-a@equipe.test");
    expect(await configDe(T2)).toBeNull();
  });

  it("o cookie de tenant de um NÃO-Master é ignorado: grava no tenant dos Tickets", async () => {
    // O cookie diz QUAL tenant o Master quer administrar — nunca SE ele é
    // Master. Um dono comum que forje o cookie continua no próprio tenant.
    const donoA = await usuario({ role: "admin", owner: true, tenantId: T1 });
    sessao(donoA, T1);
    cookieStore["lf_admin_tenant"] = T2;

    await putAvisos(req("PUT", { newTicketEmail: "forjado@equipe.test" }));

    expect((await configDe(T1))?.newTicketEmail).toBe("forjado@equipe.test");
    expect(await configDe(T2)).toBeNull();
  });

  it("o Master com o cookie em OUTRO tenant: 403 — os Tickets não têm configuração fora do dono", async () => {
    // Antes (2B) o Master administrava o tenant escolhido. Com os Tickets presos
    // ao leadforge, salvar num tenant que a triagem nunca lê pareceria funcionar
    // e não faria nada.
    const master = await usuario({ role: "admin", master: true, tenantId: T1 });
    sessao(master, T1);
    cookieStore["lf_admin_tenant"] = T2;

    const res = await putAvisos(
      req("PUT", { newTicketEmail: "via-master@equipe.test" }),
    );

    expect(res.status).toBe(403);
    expect(await configDe(T2)).toBeNull();
    expect(await configDe(T1)).toBeNull();
  });

  it("o Master sem cookie administra o tenant dos Tickets", async () => {
    const master = await usuario({ role: "admin", master: true, tenantId: T1 });
    sessao(master, T1);

    const res = await putAvisos(
      req("PUT", { newTicketEmail: "via-master@equipe.test" }),
    );

    expect(res.status).toBe(200);
    expect((await configDe(T1))?.newTicketEmail).toBe("via-master@equipe.test");
  });
});

// ---------------------------------------------------------------------------
// Reenvio
// ---------------------------------------------------------------------------

async function novaOS() {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  const { ticket } = await createTicket({
    space: SPACE,
    type: "suporte",
    category: "site_b2b",
    subject: "Relatório não abre",
    requesterName: "Joana",
    requesterEmail: "joana@cliente.test",
    priority: "MEDIUM",
    consent: true,
  } as PublicTicketInput);
  criados.tickets.push(ticket.id);
  if (ticket.taskId) criados.tasks.push(ticket.taskId);
  // O e-mail cadastrado é do tenant que o repositório usa ("leadforge").
  await prisma.ticketNotificationConfig.upsert({
    where: { tenantId_space: { tenantId: "leadforge", space: SPACE } },
    create: {
      tenantId: "leadforge",
      space: SPACE,
      newTicketEmail: CONFIGURADO,
    },
    update: { newTicketEmail: CONFIGURADO },
  });
  return ticket;
}

const postReenvio = (id: string) =>
  reenviar(
    new NextRequest(
      `http://localhost/api/painel/tickets/${id}/reenviar-abertura`,
      {
        method: "POST",
      },
    ),
    { params: Promise.resolve({ id }) },
  );

const falharUmaVez = () =>
  vi.mocked(sendEmail).mockResolvedValueOnce({
    success: false,
    error:
      "Invalid login: 535 5.7.8 authentication failed for smtp.hostinger.com",
  });

describe("reenvio — quem pode", () => {
  afterEach(async () => {
    await prisma.ticketNotificationConfig.deleteMany({
      where: { tenantId: "leadforge", space: SPACE },
    });
  });

  it("sem sessão: 401, e nenhum e-mail", async () => {
    const os = await novaOS();
    sessao(null);
    expect((await postReenvio(os.id)).status).toBe(401);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("colaborador: 403, e nenhum e-mail", async () => {
    const os = await novaOS();
    const colab = await usuario({ role: "colaborador" });
    sessao(colab);
    expect((await postReenvio(os.id)).status).toBe(403);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("chamado inexistente: 404", async () => {
    const admin = await usuario({ role: "admin" });
    sessao(admin);
    expect((await postReenvio("nao-existe")).status).toBe(404);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("chamado de OUTRO espaço: 404 e nenhum e-mail — mesmo para admin", async () => {
    const os = await novaOS();
    const admin = await usuario({ role: "admin" });
    sessao(admin);
    vi.mocked(getActiveSpaceId).mockResolvedValue("marketing");

    expect((await postReenvio(os.id)).status).toBe(404);
    expect(sendEmail).not.toHaveBeenCalled();
    // E nem uma linha de entrega foi criada por quem não deveria enxergar a OS.
    expect(
      await prisma.ticketEmailDelivery.count({ where: { ticketId: os.id } }),
    ).toBe(0);
  });
});

describe("reenvio — comportamento", () => {
  afterEach(async () => {
    await prisma.ticketNotificationConfig.deleteMany({
      where: { tenantId: "leadforge", space: SPACE },
    });
  });

  it("depois da falha, o reenvio entrega e o detalhe da OS passa a dizer ENVIADO", async () => {
    const os = await novaOS();
    falharUmaVez();
    await deliverOpeningEmail(os.id, { trigger: "CREATE" }); // a tentativa original, que falhou
    const admin = await usuario({ role: "admin" });
    sessao(admin);

    const res = await postReenvio(os.id);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, outcome: "SENT" });
    const row = await prisma.ticketEmailDelivery.findFirstOrThrow({
      where: { ticketId: os.id },
    });
    expect(row.status).toBe("SENT");
    expect(row.attempts).toBe(2);
  });

  it("com o aviso JÁ enviado, NÃO reenvia — responde que já saiu", async () => {
    const os = await novaOS();
    await deliverOpeningEmail(os.id, { trigger: "CREATE" });
    vi.mocked(sendEmail).mockClear();
    const admin = await usuario({ role: "admin" });
    sessao(admin);

    const res = await postReenvio(os.id);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.outcome).toBe("ALREADY_SENT");
    expect(body.message).toMatch(/já foi enviado/i);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("clicar várias vezes não duplica: um único e-mail sai", async () => {
    const os = await novaOS();
    falharUmaVez();
    await deliverOpeningEmail(os.id, { trigger: "CREATE" });
    vi.mocked(sendEmail).mockClear();
    vi.mocked(sendEmail).mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 100));
      return { success: true };
    });
    const admin = await usuario({ role: "admin" });
    sessao(admin);

    const respostas = await Promise.all([
      postReenvio(os.id),
      postReenvio(os.id),
      postReenvio(os.id),
    ]);

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const status = respostas.map((r) => r.status).sort();
    // Uma entregou (200); as outras ou já viam SENT (200) ou o envio em curso (409).
    expect(status.filter((s) => s === 200).length).toBeGreaterThanOrEqual(1);
    for (const s of status) expect([200, 409]).toContain(s);
  });

  it("SMTP recusando de novo: 502 com a CATEGORIA — nunca o erro cru", async () => {
    const os = await novaOS();
    const admin = await usuario({ role: "admin" });
    sessao(admin);
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error:
        "Invalid login: 535 5.7.8 authentication failed for smtp.hostinger.com",
    });

    const res = await postReenvio(os.id);

    expect(res.status).toBe(502);
    const texto = JSON.stringify(await res.json());
    expect(texto).toMatch(/credenciais/i);
    expect(texto).not.toMatch(/hostinger|535|Invalid login/i);
    // A OS segue intacta e a falha continua registrada para nova tentativa.
    expect(
      await prisma.ticket.findUnique({ where: { id: os.id } }),
    ).not.toBeNull();
    const row = await prisma.ticketEmailDelivery.findFirstOrThrow({
      where: { ticketId: os.id },
    });
    expect(row.status).toBe("FAILED");
  });

  it("reenvio logo depois de outro: 429 com Retry-After, sem SMTP, sem erro cru — e a autoria fica gravada", async () => {
    const os = await novaOS();
    const admin = await usuario({ role: "admin" });
    sessao(admin);
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error:
        "Invalid login: 535 5.7.8 authentication failed for smtp.hostinger.com",
    });
    expect((await postReenvio(os.id)).status).toBe(502);
    vi.mocked(sendEmail).mockClear();

    const res = await postReenvio(os.id);

    expect(res.status).toBe(429);
    const espera = Number(res.headers.get("Retry-After"));
    expect(espera).toBeGreaterThan(0);
    expect(espera).toBeLessThanOrEqual(60);
    const body = await res.json();
    expect(body).toMatchObject({
      ok: false,
      outcome: "RATE_LIMITED",
      reason: "COOLDOWN",
      retryAfterSeconds: espera,
    });
    expect(body.error).toMatch(/aguarde/i);
    expect(JSON.stringify(body)).not.toMatch(/hostinger|535|Invalid login/i);
    expect(sendEmail).not.toHaveBeenCalled();

    // Uma tentativa gravada (a que foi ao SMTP) — o bloqueio não cria outra —,
    // com QUEM pediu, vindo da sessão e nunca do corpo da requisição.
    const tentativas = await prisma.ticketEmailAttempt.findMany({
      where: { delivery: { ticketId: os.id } },
    });
    expect(tentativas).toHaveLength(1);
    expect(tentativas[0]).toMatchObject({
      trigger: "RESEND",
      requestedById: admin.id,
      outcome: "FAILED",
    });
  });

  it("o intervalo vale para a OS, não para a pessoa: outro admin também recebe 429", async () => {
    const os = await novaOS();
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error: "ECONNREFUSED",
    });
    const primeiro = await usuario({ role: "admin" });
    sessao(primeiro);
    await postReenvio(os.id);
    vi.mocked(sendEmail).mockClear();

    const segundo = await usuario({ role: "admin" });
    sessao(segundo);
    const res = await postReenvio(os.id);

    expect(res.status).toBe(429);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("sem destinatário: 422 com o motivo — e cadastrar o e-mail destrava o reenvio", async () => {
    // Espaço SEM padrão em código (marketing), sem cadastro e sem SMTP: não há
    // ninguém a quem avisar. A OS é montada direto porque o espaço não tem o
    // formulário público habilitado.
    vi.stubEnv("SMTP_USER", "");
    vi.stubEnv("SMTP_PASS", "");
    vi.stubEnv("EMAIL_USER", "");
    vi.stubEnv("EMAIL_PASSWORD", "");
    const numero = 970_000 + Math.floor(Math.random() * 9_000);
    const os = await prisma.ticket.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        number: numero,
        code: `MK-${numero}`,
        type: "suporte",
        requesterName: "Solicitante",
        requesterEmail: `req-${randomUUID()}@cliente.test`,
      },
    });
    criados.tickets.push(os.id);
    vi.mocked(getActiveSpaceId).mockResolvedValue("marketing");
    const admin = await usuario({ role: "admin" });
    sessao(admin);

    const res = await postReenvio(os.id);

    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/nenhum e-mail cadastrado/i);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(
      (
        await prisma.ticketEmailDelivery.findFirstOrThrow({
          where: { ticketId: os.id },
        })
      ).status,
    ).toBe("SKIPPED");

    // A equipe cadastra o e-mail do espaço; agora o reenvio entrega.
    await prisma.ticketNotificationConfig.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        newTicketEmail: CONFIGURADO,
      },
    });
    try {
      const depois = await postReenvio(os.id);
      expect(depois.status).toBe(200);
      expect(sendEmail).toHaveBeenCalledTimes(1);
      expect(vi.mocked(sendEmail).mock.calls[0][0].to).toEqual([CONFIGURADO]);
    } finally {
      await prisma.ticketNotificationConfig.deleteMany({
        where: { tenantId: "leadforge", space: "marketing" },
      });
    }
  });

  it("envio em curso (reserva recente): 409, sem enviar", async () => {
    const os = await novaOS();
    await prisma.ticketEmailDelivery.create({
      data: { ticketId: os.id, kind: "OPENING", claimedAt: new Date() },
    });
    const admin = await usuario({ role: "admin" });
    sessao(admin);

    const res = await postReenvio(os.id);

    expect(res.status).toBe(409);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("reserva vencida não bloqueia o reenvio", async () => {
    const os = await novaOS();
    await prisma.ticketEmailDelivery.create({
      data: {
        ticketId: os.id,
        kind: "OPENING",
        claimedAt: new Date(Date.now() - CLAIM_LEASE_MS - 5_000),
      },
    });
    const admin = await usuario({ role: "admin" });
    sessao(admin);

    expect((await postReenvio(os.id)).status).toBe(200);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});
