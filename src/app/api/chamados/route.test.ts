/**
 * Teste de segurança de POST /api/chamados (rota PÚBLICA, sem sessão) —
 * item de teste obrigatório: usuário público não controla campos internos.
 * `createTicket` é mockado — não precisa de Postgres (o fluxo real de
 * criação Ticket→Task é coberto em lib/tickets/repository.integration.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/rate-limit", () => ({
  rateLimit: vi.fn(() => ({ ok: true, retryAfterSeconds: 0 })),
}));
vi.mock("@backend/lib/turnstile", () => ({
  // Padrão = Turnstile DESLIGADO no servidor (como em local/test): o helper
  // real devolve true quando não há TURNSTILE_SECRET_KEY.
  verifyTurnstile: vi.fn().mockResolvedValue(true),
}));
// O aviso à equipe (e-mail com desfecho gravado + notificação na plataforma)
// mora em `runTicketOpenedSideEffects` e é coberto, com banco, em
// `lib/tickets/opening-email.integration.test.ts` e
// `lib/tickets/notifications.integration.test.ts`. Aqui só importa QUANDO a
// rota o dispara: depois de a OS existir, e nunca antes.
vi.mock("@backend/lib/tickets/on-opened", () => ({
  runTicketOpenedSideEffects: vi
    .fn()
    .mockResolvedValue({ email: null, notified: null }),
}));
vi.mock("@backend/lib/tickets/repository", () => ({
  createTicket: vi.fn(),
  logTicketEvent: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@backend/lib/tickets/form-config", () => ({
  getTicketForm: vi.fn(() => ({
    enabled: true,
    codePrefix: "MF",
    notifyEmails: [],
    types: [{ value: "suporte", label: "Suporte" }],
    categories: [],
    brand: { name: "MyFamily", initial: "M", color: "#000", colorTo: "#111" },
  })),
}));

import { createTicket } from "@backend/lib/tickets/repository";
import { verifyTurnstile } from "@backend/lib/turnstile";
import { rateLimit } from "@backend/lib/rate-limit";
import { runTicketOpenedSideEffects } from "@backend/lib/tickets/on-opened";
import { POST } from "./route";

const createTicketMock = createTicket as unknown as ReturnType<typeof vi.fn>;
const verifyTurnstileMock = verifyTurnstile as unknown as ReturnType<
  typeof vi.fn
>;
const rateLimitMock = rateLimit as unknown as ReturnType<typeof vi.fn>;
const sideEffectsMock = runTicketOpenedSideEffects as unknown as ReturnType<
  typeof vi.fn
>;

function req(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/chamados", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "1.2.3.4",
    },
    body: JSON.stringify(body),
  });
}

function validBody(extra: Record<string, unknown> = {}) {
  return {
    space: "myfamily",
    type: "suporte",
    requesterName: "Solicitante Teste",
    requesterEmail: "solicitante@example.com",
    consent: true,
    ...extra,
  };
}

beforeEach(() => {
  verifyTurnstileMock.mockReset();
  verifyTurnstileMock.mockResolvedValue(true);
  rateLimitMock.mockReset();
  rateLimitMock.mockReturnValue({ ok: true, retryAfterSeconds: 0 });
  sideEffectsMock.mockReset();
  sideEffectsMock.mockResolvedValue({ email: null, notified: null });
  createTicketMock.mockReset();
  createTicketMock.mockResolvedValue({
    ticket: {
      id: "ticket-1",
      code: "MF-0001",
      number: 1,
      requesterEmail: "solicitante@example.com",
    },
    created: { id: "ticket-1", code: "MF-0001", number: 1 },
  });
});

describe("POST /api/chamados — usuário público não controla campos internos", () => {
  it("assigneeId/tenantId/taskId/status/departamento enviados pelo cliente NUNCA chegam em createTicket", async () => {
    await POST(
      req(
        validBody({
          assigneeId: "user-arbitrario",
          tenantId: "outro-tenant",
          taskId: "task-arbitraria",
          status: "CLOSED",
          departamento: "financeiro",
          internalNotes: "nota interna injetada",
          createdById: "alguem",
          clientId: "cliente-arbitrario",
        }),
      ),
    );

    expect(createTicketMock).toHaveBeenCalledTimes(1);
    const [data] = createTicketMock.mock.calls[0];
    expect(data).not.toHaveProperty("assigneeId");
    expect(data).not.toHaveProperty("tenantId");
    expect(data).not.toHaveProperty("taskId");
    expect(data).not.toHaveProperty("status");
    expect(data).not.toHaveProperty("departamento");
    expect(data).not.toHaveProperty("internalNotes");
    expect(data).not.toHaveProperty("createdById");
    expect(data).not.toHaveProperty("clientId");
  });

  it("space/type/requesterName/requesterEmail/consent (únicos campos do schema público) chegam corretos", async () => {
    await POST(req(validBody()));

    expect(createTicketMock).toHaveBeenCalledTimes(1);
    const [data, opts] = createTicketMock.mock.calls[0];
    expect(data.space).toBe("myfamily");
    expect(data.type).toBe("suporte");
    expect(data.requesterName).toBe("Solicitante Teste");
    expect(data.requesterEmail).toBe("solicitante@example.com");
    expect(data.consent).toBe(true);
    // `source`/`createdById` são decididos pelo SERVIDOR (opts), nunca pelo body.
    // `attachments` entra sempre; vazio quando a abertura veio em JSON
    // (sem multipart). O contrato mudou de propósito nesta rodada.
    expect(opts).toEqual({ source: "public", attachments: [] });
  });

  it("honeypot preenchido com conteúdo real (bot) nunca chama createTicket — o Zod (max 0) já rejeita antes do honeypot em código rodar", async () => {
    const res = await POST(req(validBody({ website: "http://bot.example" })));

    expect(res.status).toBe(400); // publicTicketSchema: website precisa ter length 0
    expect(createTicketMock).not.toHaveBeenCalled();
  });

  it("honeypot vazio (comportamento normal de humano) passa e chama createTicket normalmente", async () => {
    const res = await POST(req(validBody({ website: "", fax: "" })));

    expect(res.status).toBe(200);
    expect(createTicketMock).toHaveBeenCalledTimes(1);
  });

  it("assunto informado pelo solicitante chega em createTicket (campo novo do formulário)", async () => {
    await POST(req(validBody({ subject: "Impressora do fiscal não imprime" })));

    const [data] = createTicketMock.mock.calls[0];
    expect(data.subject).toBe("Impressora do fiscal não imprime");
  });
});

describe("POST /api/chamados — Turnstile", () => {
  it("token recusado NUNCA cria chamado", async () => {
    verifyTurnstileMock.mockResolvedValue(false);

    const res = await POST(req(validBody({ turnstileToken: "token-falso" })));

    expect(res.status).toBe(400);
    expect(createTicketMock).not.toHaveBeenCalled();
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining("anti-bot"),
    });
  });

  it("token válido segue o fluxo normal e o chamado é criado", async () => {
    const res = await POST(req(validBody({ turnstileToken: "token-bom" })));

    expect(res.status).toBe(200);
    expect(createTicketMock).toHaveBeenCalledTimes(1);
  });

  it("verifica com o token e o IP do solicitante — nunca com o token só", async () => {
    await POST(req(validBody({ turnstileToken: "token-bom" })));

    expect(verifyTurnstileMock).toHaveBeenCalledWith("token-bom", "1.2.3.4");
  });

  it("com Turnstile DESLIGADO no servidor, chamado sem token continua funcionando (local/test)", async () => {
    // verifyTurnstile real devolve true sem TURNSTILE_SECRET_KEY.
    const res = await POST(req(validBody()));

    expect(res.status).toBe(200);
    expect(verifyTurnstileMock).toHaveBeenCalledWith(undefined, "1.2.3.4");
    expect(createTicketMock).toHaveBeenCalledTimes(1);
  });

  it("a verificação acontece ANTES de qualquer escrita — bot recusado não custa createTicket", async () => {
    verifyTurnstileMock.mockResolvedValue(false);
    await POST(req(validBody({ turnstileToken: "x" })));
    expect(createTicketMock).not.toHaveBeenCalled();
  });

  it("o token nunca vaza na resposta", async () => {
    // `createTicket` recebe o objeto validado inteiro (o honeypot `website`
    // também viaja assim, desde antes) e monta a linha campo a campo — o
    // token é um extra ignorado, nunca persistido. O que importa provar aqui
    // é que ele não volta pro navegador de quem abriu o chamado.
    const res = await POST(req(validBody({ turnstileToken: "token-bom" })));

    expect(JSON.stringify(await res.json())).not.toContain("token-bom");
  });
});

describe("POST /api/chamados — demais barreiras públicas", () => {
  it("rate limit estourado devolve 429 e não cria chamado", async () => {
    rateLimitMock.mockReturnValue({ ok: false, retryAfterSeconds: 42 });

    const res = await POST(req(validBody()));

    expect(res.status).toBe(429);
    expect(createTicketMock).not.toHaveBeenCalled();
  });

  it("sem consentimento LGPD o chamado não é criado", async () => {
    const res = await POST(req(validBody({ consent: false })));

    expect(res.status).toBe(400);
    expect(createTicketMock).not.toHaveBeenCalled();
  });

  it("falha nos avisos NÃO desfaz o chamado — a pessoa recebe o código do mesmo jeito", async () => {
    // O orquestrador não lança por contrato; se um dia lançar, a OS já existe
    // e a resposta não pode virar 500.
    sideEffectsMock.mockRejectedValue(new Error("qualquer coisa"));

    const res = await POST(req(validBody()));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      ticket: { code: "MF-0001" },
    });
    expect(createTicketMock).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/chamados — avisos só depois de a OS existir (adendo 2B)", () => {
  it("dispara os avisos UMA vez, com o id do chamado recém-criado", async () => {
    await POST(req(validBody()));

    expect(sideEffectsMock).toHaveBeenCalledTimes(1);
    // Só o id: e-mail do solicitante e token nunca viajam por este caminho.
    expect(sideEffectsMock).toHaveBeenCalledWith("ticket-1");
  });

  it("dispara DEPOIS de criar — nunca antes de a OS existir", async () => {
    await POST(req(validBody()));

    const criou = createTicketMock.mock.invocationCallOrder[0];
    const avisou = sideEffectsMock.mock.invocationCallOrder[0];
    expect(criou).toBeLessThan(avisou);
  });

  it("sem OS criada, nenhum aviso: consentimento, token, honeypot e rate limit", async () => {
    // É o que garante "não avisar rascunho": rascunho vive no navegador e
    // nunca chega aqui, e tudo que a rota recusa também não avisa ninguém.
    verifyTurnstileMock.mockResolvedValueOnce(false);
    await POST(req(validBody()));

    await POST(req(validBody({ consent: false })));

    await POST(req(validBody({ website: "https://spam.test" })));

    rateLimitMock.mockReturnValueOnce({ ok: false, retryAfterSeconds: 30 });
    await POST(req(validBody()));

    expect(createTicketMock).not.toHaveBeenCalled();
    expect(sideEffectsMock).not.toHaveBeenCalled();
  });

  it("dado inválido não cria OS nem avisa ninguém", async () => {
    await POST(req({ space: "myfamily" }));

    expect(createTicketMock).not.toHaveBeenCalled();
    expect(sideEffectsMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/chamados — referência de projeto (Fase B, item 20)", () => {
  it("aceita a referência TEXTUAL informada pelo solicitante", async () => {
    await POST(req(validBody({ projectReference: "Projeto Integração B2B" })));

    const [data] = createTicketMock.mock.calls[0];
    expect(data.projectReference).toBe("Projeto Integração B2B");
  });

  it("projectPlanId enviado pelo navegador NUNCA chega em createTicket", async () => {
    // O formulário é público e sem autenticação: um id de projeto escolhido
    // por quem abre não é confiável e não pode virar vínculo real.
    await POST(
      req(
        validBody({
          projectPlanId: "plan-arbitrario",
          projectPlanStageId: "stage-arbitraria",
        }),
      ),
    );

    const [data] = createTicketMock.mock.calls[0];
    expect(data).not.toHaveProperty("projectPlanId");
    expect(data).not.toHaveProperty("projectPlanStageId");
  });

  it("sem referência, o campo não é inventado", async () => {
    await POST(req(validBody()));

    const [data] = createTicketMock.mock.calls[0];
    expect(data.projectReference).toBeUndefined();
  });
});
