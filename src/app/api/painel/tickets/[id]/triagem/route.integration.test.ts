/**
 * Autorização da rota de triagem, contra Postgres real.
 *
 * Concluir a triagem decide prioridade, estimativa, valor/hora congelado,
 * faturabilidade, exposição e a necessidade de aprovação do solicitante —
 * por isso é `requireAdmin`. Só a SESSÃO é simulada (`@/auth`); guard,
 * repositório e banco são os de verdade. O envio de e-mail é simulado para o
 * teste não depender de SMTP.
 *
 * Como rodar localmente:
 *   npm run test -- triagem/route.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
vi.mock("@backend/lib/email", () => ({
  getEmailConfig: vi.fn(() => ({ from: { address: "noreply@example.com" } })),
  // O `sendEmail` REAL devolve `{ success }` e nunca lança — o mock segue o
  // mesmo contrato. (Um mock que só resolve `undefined` esconde exatamente o
  // bug de tratar "não lançou" como "enviou".)
  sendEmail: vi.fn().mockResolvedValue({ success: true }),
}));
// A rota importa `sendEmail` de `@backend/lib/email` (acima), mas o aviso
// QUEUE_ENTERED (2C, etapa 7, `deliverQueueEnteredEmail`) importa de
// `@backend/lib/email/sender` DIRETO — o mesmo padrão de `opening-email.ts`. Sem
// este segundo mock, a trava de SMTP barraria o teste de propósito (nunca
// se mocka SÓ o índice — ver `docs/politica-de-validacao.md`).
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { sendEmail } from "@backend/lib/email";
import {
  clearSpaceEmailEventConfig,
  saveSpaceEmailEventConfig,
} from "@backend/lib/email/space-event-config";
import { getSpace } from "@backend/lib/spaces/config";
import { setBillableRate } from "@backend/lib/jornada/finance/repository";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import { GET, POST } from "./route";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";
const OUTRO_ESPACO = "marketing";
const ADMIN = { id: "triagem-route-admin", role: "admin" };
// Colaborador COM acesso ao espaço: pertencer ao espaço não é autorização.
const COLABORADOR = {
  id: "triagem-route-colab",
  role: "colaborador",
  spaces: [SPACE],
};

const ticketIds: string[] = [];
const taskIds: string[] = [];

const TRIAGEM = {
  priority: "HIGH",
  estimatedMinutes: 60,
  technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
  billable: false,
  billingReason: "Cortesia",
};

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

function postTriagem(ticketId: string, body: unknown = TRIAGEM) {
  return POST(
    new NextRequest(`http://localhost/api/painel/tickets/${ticketId}/triagem`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    params(ticketId),
  );
}

function getPrevia(ticketId: string) {
  return GET(
    new NextRequest(`http://localhost/api/painel/tickets/${ticketId}/triagem`),
    params(ticketId),
  );
}

/** Chamado recém-aberto, sem pedido de vínculo — pronto para triar. */
async function novoChamado(space: string = SPACE) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `Task de chamado ${randomUUID()}`,
      status: "TODO",
    },
    select: { id: true },
  });
  taskIds.push(task.id);
  const number =
    Math.floor(Date.now() % 900_000_000) +
    Math.floor(Math.random() * 100_000) +
    100_000_000;
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT_ID,
      space,
      number,
      code: `TR-${number}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      taskId: task.id,
    },
  });
  ticketIds.push(ticket.id);
  await prisma.task.update({
    where: { id: task.id },
    data: { ticketId: ticket.id },
  });
  return ticket;
}

async function esperarIntocado(ticketId: string) {
  const row = await prisma.ticket.findUniqueOrThrow({
    where: { id: ticketId },
  });
  expect(row.triageState).toBe("PENDING_TRIAGE");
  expect(row.billingKind).toBe("PENDING");
  expect(row.estimatedMinutes).toBeNull();
  expect(row.priority).toBe("MEDIUM");
}

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true });
  sessao(ADMIN);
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
    await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  }
  if (k.length) await prisma.task.deleteMany({ where: { id: { in: k } } });
});

describe("POST /triagem — autorização", () => {
  it("sem sessão: 401 e nada gravado", async () => {
    sessao(null);
    const ticket = await novoChamado();
    expect((await postTriagem(ticket.id)).status).toBe(401);
    await esperarIntocado(ticket.id);
  });

  it("colaborador do espaço (sem permissão): 403, nada gravado e nenhum e-mail", async () => {
    sessao(COLABORADOR);
    const ticket = await novoChamado();

    const res = await postTriagem(ticket.id);

    expect(res.status).toBe(403);
    await esperarIntocado(ticket.id);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("administrador conclui a triagem", async () => {
    const ticket = await novoChamado();

    const res = await postTriagem(ticket.id);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ticket.triageState).toBe("READY");
    expect(body.ticket.billingKind).toBe("NON_BILLABLE_OTHER");
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triagedById).toBe(ADMIN.id);
    expect(row.estimatedMinutes).toBe(60);
  });

  it("chamado de OUTRO espaço: 404 e intocado — mesmo para administrador", async () => {
    const ticket = await novoChamado(OUTRO_ESPACO);

    const res = await postTriagem(ticket.id);

    expect(res.status).toBe(404);
    await esperarIntocado(ticket.id);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("chamado inexistente: 404", async () => {
    expect((await postTriagem(`inexistente-${randomUUID()}`)).status).toBe(404);
  });
});

describe("GET /triagem — prévia financeira", () => {
  it("colaborador não vê valor/hora nem exposição: 403", async () => {
    sessao(COLABORADOR);
    const ticket = await novoChamado();
    const res = await getPrevia(ticket.id);
    expect(res.status).toBe(403);
    expect(await res.json()).not.toHaveProperty("preview");
  });

  it("sem sessão: 401", async () => {
    sessao(null);
    const ticket = await novoChamado();
    expect((await getPrevia(ticket.id)).status).toBe(401);
  });

  it("administrador recebe a prévia", async () => {
    const ticket = await novoChamado();
    const res = await getPrevia(ticket.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty("preview.limitCents");
  });
});

describe("POST /triagem — e-mails do pedido de autorização", () => {
  const APROVADOR = "aprovador@cliente.test";
  const FATURAVEL = {
    priority: "HIGH",
    estimatedMinutes: 60, // 60 min × R$150 = R$150, dentro do limite
    technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
    billable: true,
  };
  const ACIMA_DO_LIMITE = { ...FATURAVEL, estimatedMinutes: 900 }; // R$2.250

  async function configurar(exigir: boolean | null) {
    await prisma.ticketApproverConfig.deleteMany({
      where: { tenantId: TENANT_ID, space: SPACE },
    });
    if (exigir === null) return;
    await prisma.ticketApproverConfig.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        primaryEmail: APROVADOR,
        requireExternalApproval: exigir,
      },
    });
  }

  beforeEach(async () => {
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
    await configurar(null);
  });

  afterEach(async () => {
    await configurar(null);
    await prisma.billableRate.deleteMany({
      where: { tenantId: TENANT_ID, space: SPACE, scope: "SPACE" },
    });
  });

  const html = (n: number) =>
    String(vi.mocked(sendEmail).mock.calls[n][0].html);
  const para = (n: number) => vi.mocked(sendEmail).mock.calls[n][0].to;

  it("com aprovador: o pedido vai a ELE e o solicitante recebe cópia informativa", async () => {
    await configurar(true);
    const ticket = await novoChamado();

    const res = await postTriagem(ticket.id, FATURAVEL);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.emailSent).toBe(true);
    expect(body.requesterNotified).toBe(true);

    expect(sendEmail).toHaveBeenCalledTimes(2);
    // 1º: o aprovador, com os botões.
    expect(para(0)).toBe(APROVADOR);
    expect(html(0)).toContain("Aprovar execução");
    // 2º: o solicitante, informado — e SEM botões, porque quem decide é outro.
    expect(para(1)).toBe(
      (await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } }))
        .requesterEmail,
    );
    expect(html(1)).not.toContain("Aprovar execução");
    expect(html(1)).not.toContain("aprovacao?t=");
  });

  it("CC do Space: aprovador NUNCA recebe CC; cópia ao solicitante pode", async () => {
    await configurar(true);
    // approval_requested é bloqueado na API/serviço — grava direto para
    // provar que o dispatch ainda assim não amplia o e-mail com token.
    await prisma.spaceEmailEventConfig.upsert({
      where: {
        tenantId_space_eventKey: {
          tenantId: TENANT_ID,
          space: SPACE,
          eventKey: "ticket.approval_requested",
        },
      },
      create: {
        tenantId: TENANT_ID,
        space: SPACE,
        eventKey: "ticket.approval_requested",
        ccEmails: ["nao-deve-receber@x.test"],
      },
      update: { ccEmails: ["nao-deve-receber@x.test"] },
    });
    await saveSpaceEmailEventConfig(
      TENANT_ID,
      SPACE,
      "ticket.approval_requester_copy",
      { ccEmails: ["copia-ok@x.test"] },
    );

    const ticket = await novoChamado();
    const res = await postTriagem(ticket.id, FATURAVEL);
    expect(res.status).toBe(200);
    expect(sendEmail).toHaveBeenCalledTimes(2);

    const aprovadorCall = vi.mocked(sendEmail).mock.calls[0][0];
    expect(aprovadorCall.to).toBe(APROVADOR);
    expect(aprovadorCall.cc).toBeUndefined();
    expect(aprovadorCall.senderProfile).toBe("SUPPORT");
    expect(String(aprovadorCall.html)).toContain("aprovacao?t=");

    const copiaCall = vi.mocked(sendEmail).mock.calls[1][0];
    expect(copiaCall.cc).toEqual(["copia-ok@x.test"]);
    expect(copiaCall.senderProfile).toBe("UPDATES");
    expect(String(copiaCall.html)).not.toContain("aprovacao?t=");

    await prisma.spaceEmailEventConfig.deleteMany({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        eventKey: {
          in: ["ticket.approval_requested", "ticket.approval_requester_copy"],
        },
      },
    });
    await clearSpaceEmailEventConfig(
      TENANT_ID,
      SPACE,
      "ticket.approval_requester_copy",
    ).catch(() => undefined);
  });

  it("a cópia ao solicitante NUNCA anuncia liberação enquanto há aval pendente", async () => {
    // O risco central: "já liberado" aqui faria o solicitante contar com um
    // atendimento que ainda ninguém autorizou.
    await configurar(true);
    const ticket = await novoChamado();
    await postTriagem(ticket.id, FATURAVEL);

    const paraSolicitante = html(1);
    expect(paraSolicitante).toMatch(/aguardando autoriza/i);
    expect(paraSolicitante).not.toMatch(/liberado para execu/i);
    expect(paraSolicitante).not.toContain("Analisado e liberado");
  });

  it("aprovação DESATIVADA, mas acima do limite: continua parado e o solicitante é avisado corretamente", async () => {
    // A correção obrigatória: desativar a aprovação dispensa o aval de
    // rotina, não a autorização financeira.
    await configurar(false);
    const ticket = await novoChamado();

    const res = await postTriagem(ticket.id, ACIMA_DO_LIMITE);
    const body = await res.json();
    expect(body.ticket.triageState).toBe("AWAITING_CLIENT_APPROVAL");

    expect(para(0)).toBe(APROVADOR);
    expect(html(0)).toContain("Aprovar execução");
    expect(html(1)).not.toMatch(/liberado para execu/i);
  });

  it("aprovação DESATIVADA dentro do limite: libera, e o e-mail diz isso", async () => {
    await configurar(false);
    const ticket = await novoChamado();

    const res = await postTriagem(ticket.id, FATURAVEL);
    expect((await res.json()).ticket.triageState).toBe("READY");

    // Ninguém a autorizar: UM e-mail, ao solicitante, informando.
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(para(0)).toBe(
      (await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } }))
        .requesterEmail,
    );
    expect(html(0)).toMatch(/liberado para execu/i);
    expect(html(0)).not.toContain("Aprovar execução");
  });

  it("sem aprovador cadastrado: comportamento de sempre — um e-mail, ao solicitante", async () => {
    // Espaço nunca configurado, acima do limite: o próprio solicitante decide.
    const ticket = await novoChamado();

    await postTriagem(ticket.id, ACIMA_DO_LIMITE);

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(html(0)).toContain("Aprovar execução");
  });

  it("SMTP que RECUSA sem lançar é falha — `emailSent` não pode afirmar que saiu", async () => {
    // O `sendEmail` real captura o erro e devolve `{ success: false }`. Um
    // `try/catch` sozinho nunca dispara, e a tela — que existe para avisar da
    // falha — diria que o e-mail saiu com o servidor fora do ar.
    await configurar(true);
    const ticket = await novoChamado();
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error: "Invalid login: 535 authentication failed",
    });

    const res = await postTriagem(ticket.id, FATURAVEL);
    expect(res.status).toBe(200); // a triagem está gravada
    const body = await res.json();
    expect(body.emailSent).toBe(false);
    expect(body.requesterNotified).toBe(false);
    expect(body.ticket.triageState).toBe("AWAITING_CLIENT_APPROVAL");
    // Erro cru do SMTP nunca volta para a tela. Não usar `/535/` solto:
    // `ticket.number` (inteiro) pode conter esses dígitos por acaso.
    const leaked = JSON.stringify({
      emailSent: body.emailSent,
      requesterNotified: body.requesterNotified,
      decision: body.decision,
      error: body.error,
      message: body.message,
    });
    expect(leaked).not.toMatch(/535|authentication|Invalid login/i);
  });

  it("falha no e-mail ao solicitante não desfaz a triagem nem o pedido ao aprovador", async () => {
    await configurar(true);
    const ticket = await novoChamado();
    vi.mocked(sendEmail)
      .mockResolvedValueOnce({ success: true })
      .mockRejectedValueOnce(new Error("SMTP fora do ar"));

    const res = await postTriagem(ticket.id, FATURAVEL);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.emailSent).toBe(true); // o pedido ao aprovador saiu
    expect(body.requesterNotified).toBe(false); // a tela pode avisar
    expect(body.ticket.triageState).toBe("AWAITING_CLIENT_APPROVAL");
  });
});

describe("POST /triagem — aprovação pendente avisa a equipe no sino", () => {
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
    await prisma.ticketApproverConfig.deleteMany({
      where: { tenantId: TENANT_ID, space: SPACE },
    });
    await prisma.ticketApproverConfig.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        primaryEmail: "aprovador@cliente.test",
        requireExternalApproval: true,
      },
    });
  });

  afterEach(async () => {
    await prisma.notification.deleteMany({
      where: { entityType: "ticket", entityId: { in: ticketIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds.splice(0) } } });
    await prisma.ticketApproverConfig.deleteMany({
      where: { tenantId: TENANT_ID, space: SPACE },
    });
    await prisma.billableRate.deleteMany({
      where: { tenantId: TENANT_ID, space: SPACE, scope: "SPACE" },
    });
  });

  const FATURAVEL_60 = {
    priority: "HIGH",
    estimatedMinutes: 60,
    technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
    billable: true,
  };
  const daOS = (ticketId: string) =>
    prisma.notification.findMany({
      where: { entityType: "ticket", entityId: ticketId },
    });

  it("avisa quem NÃO triou, e não avisa quem acabou de triar", async () => {
    const quemTriou = await membro("admin");
    const colega = await membro("colaborador", [SPACE]);
    sessao({ id: quemTriou, role: "admin" });
    const ticket = await novoChamado();

    const res = await postTriagem(ticket.id, FATURAVEL_60);
    expect(res.status).toBe(200);

    const mine = (await daOS(ticket.id)).filter((n) =>
      userIds.includes(n.userId),
    );
    expect(mine.map((n) => n.userId)).toEqual([colega]);
    expect(mine[0].type).toBe("ticket.approval_requested");
    expect(mine[0].title).toMatch(/Aprovação pendente/);
    expect(mine[0].entityId).toBe(ticket.id);
  });

  it("nem o token do e-mail do aprovador nem o e-mail dele vão para a notificação ou para a trilha", async () => {
    const quemTriou = await membro("admin");
    await membro("colaborador", [SPACE]);
    sessao({ id: quemTriou, role: "admin" });
    const ticket = await novoChamado();

    await postTriagem(ticket.id, FATURAVEL_60);

    // O token cru só existe no e-mail que saiu ao aprovador.
    const htmlDoAprovador = String(vi.mocked(sendEmail).mock.calls[0][0].html);
    const token = /aprovacao\?t=([a-f0-9]{64})/.exec(htmlDoAprovador)?.[1];
    expect(token).toBeTruthy();

    const linhas = [
      ...(await daOS(ticket.id)),
      ...(await prisma.commercialFlowEvent.findMany({
        where: { ticketId: ticket.id },
      })),
    ];
    expect(linhas.length).toBeGreaterThan(0);
    for (const linha of linhas) {
      const tudo = JSON.stringify(linha);
      expect(tudo).not.toContain(token as string);
      expect(tudo).not.toContain("aprovador@cliente.test");
    }
  });

  it("triagem SEM aprovação não gera aviso de aprovação pendente", async () => {
    const quemTriou = await membro("admin");
    await membro("colaborador", [SPACE]);
    sessao({ id: quemTriou, role: "admin" });
    const ticket = await novoChamado();

    // Não faturável: ninguém a autorizar.
    const res = await postTriagem(ticket.id, {
      priority: "HIGH",
      estimatedMinutes: 60,
      technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
      billable: false,
      billingReason: "Cortesia",
    });

    expect(res.status).toBe(200);
    expect(
      (await daOS(ticket.id)).filter(
        (n) => n.type === "ticket.approval_requested",
      ),
    ).toHaveLength(0);
  });

  it("falha do sino não desfaz a triagem", async () => {
    const quemTriou = await membro("admin");
    await membro("colaborador", [SPACE]);
    sessao({ id: quemTriou, role: "admin" });
    const ticket = await novoChamado();
    // Sem usuário com vínculo o sino não tem para quem — e a triagem segue.
    await prisma.tenantMembership.deleteMany({
      where: { userId: { in: userIds } },
    });

    const res = await postTriagem(ticket.id, FATURAVEL_60);

    expect(res.status).toBe(200);
    expect((await res.json()).ticket.triageState).toBe(
      "AWAITING_CLIENT_APPROVAL",
    );
  });
});

/**
 * Regressão F2 (`docs/tickets-2c-fila-sla.md`, seção 2) — a configuração
 * financeira que a triagem aplica é SEMPRE a do `leadforge`, nunca a do
 * tenant que o cookie da sessão aponta.
 *
 * Um Master opera a plataforma inteira e pode estar com OUTRO tenant
 * selecionado. Se a decisão seguisse esse cookie, ele veria (GET) e aplicaria
 * (POST) o limite de exposição de um tenant que os Tickets nunca leem: o
 * mesmo chamado passaria ou pararia conforme a tela em que o Master estivesse
 * — e o snapshot gravado no chamado registraria um limite que não é o que
 * vale. A trava é o tenant EXPLÍCITO nas duas pontas
 * (`getPricingSettings(space, TICKETS_TENANT_ID)`).
 */
describe("triagem — Master com outro tenant selecionado (regressão F2)", () => {
  // Limite do `leadforge`: R$ 2.000,00 — o chamado de R$ 150,00 cabe.
  const LIMITE_DONO = 200_000;
  // Limite do tenant do cookie: R$ 1,00 — o MESMO chamado estouraria.
  const LIMITE_OUTRO = 100;
  const OUTRO_TENANT = `master-outro-${randomUUID().slice(0, 8)}`;

  const FATURAVEL_150 = {
    priority: "HIGH",
    estimatedMinutes: 60, // 60 min × R$ 150,00/h = R$ 150,00
    technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
    billable: true,
  };

  let masterId = "";

  beforeEach(async () => {
    const master = await prisma.user.create({
      data: {
        email: `master-${randomUUID()}@exemplo.test`,
        password: "hash-de-teste-nao-real",
        name: "Master",
        role: "admin",
        isMasterAdmin: true,
        active: true,
      },
      select: { id: true },
    });
    masterId = master.id;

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

    await prisma.pricingSettings.upsert({
      where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
      create: {
        tenantId: TENANT_ID,
        space: SPACE,
        ticketOpenExposureLimitCents: LIMITE_DONO,
      },
      update: { ticketOpenExposureLimitCents: LIMITE_DONO },
    });
    // A configuração "vizinha", que o cookie do Master aponta.
    await prisma.pricingSettings.upsert({
      where: { tenantId_space: { tenantId: OUTRO_TENANT, space: SPACE } },
      create: {
        tenantId: OUTRO_TENANT,
        space: SPACE,
        ticketOpenExposureLimitCents: LIMITE_OUTRO,
        ticketTriageSlaHours: 999,
      },
      update: {
        ticketOpenExposureLimitCents: LIMITE_OUTRO,
        ticketTriageSlaHours: 999,
      },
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

    // É ISTO que o teste manipula: a sessão do Master com o cookie noutro
    // tenant. Tudo o mais — guard, repositório, banco — é o de verdade.
    vi.mocked(getCurrentTenantId).mockResolvedValue(OUTRO_TENANT);
    sessao({ id: masterId, role: "admin" });
  });

  afterEach(async () => {
    vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);
    await prisma.pricingSettings.deleteMany({
      where: { tenantId: OUTRO_TENANT },
    });
    await prisma.tenant.deleteMany({ where: { id: OUTRO_TENANT } });
    await prisma.billableRate.deleteMany({
      where: { tenantId: TENANT_ID, space: SPACE, scope: "SPACE" },
    });
    if (masterId) await prisma.user.deleteMany({ where: { id: masterId } });
  });

  it("a DECISÃO usa o limite do leadforge, não o do tenant selecionado", async () => {
    const ticket = await novoChamado();

    const res = await postTriagem(ticket.id, FATURAVEL_150);

    expect(res.status).toBe(200);
    const body = await res.json();
    // Com o limite do tenant vizinho (R$ 1,00) isto seria
    // AWAITING_CLIENT_APPROVAL e um link de aprovação teria sido emitido.
    expect(body.ticket.triageState).toBe("READY");
    expect(body.decision.limitCents).toBe(LIMITE_DONO);

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    // O SNAPSHOT gravado no chamado é o que explica a decisão meses depois.
    expect(row.exposureLimitCentsSnapshot).toBe(LIMITE_DONO);
    expect(row.requiresClientApproval).toBe(false);
    expect(
      await prisma.ticketApprovalToken.count({ where: { ticketId: row.id } }),
    ).toBe(0);
  });

  it("a PRÉVIA (GET) mostra o limite e o SLA do leadforge, não os do tenant selecionado", async () => {
    const ticket = await novoChamado();

    const res = await getPrevia(ticket.id);

    expect(res.status).toBe(200);
    const { preview } = await res.json();
    expect(preview.limitCents).toBe(LIMITE_DONO);
    expect(preview.triageSlaHours).not.toBe(999);
  });

  it("nenhuma configuração do tenant selecionado é alterada pela triagem", async () => {
    const ticket = await novoChamado();

    await postTriagem(ticket.id, FATURAVEL_150);

    const vizinho = await prisma.pricingSettings.findUniqueOrThrow({
      where: { tenantId_space: { tenantId: OUTRO_TENANT, space: SPACE } },
    });
    expect(vizinho.ticketOpenExposureLimitCents).toBe(LIMITE_OUTRO);
    expect(vizinho.ticketTriageSlaHours).toBe(999);
    // E o chamado continua sendo do dono, nunca do tenant do cookie.
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.tenantId).toBe(TENANT_ID);
  });
});
