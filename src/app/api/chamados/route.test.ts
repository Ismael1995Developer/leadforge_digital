/**
 * Teste de segurança de POST /api/chamados (rota PÚBLICA, sem sessão) —
 * item de teste obrigatório: usuário público não controla campos internos.
 * `createTicket` é mockado — não precisa de Postgres (o fluxo real de
 * criação Ticket→Task é coberto em lib/tickets/repository.integration.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/rate-limit", () => ({
  rateLimit: vi.fn(() => ({ ok: true, retryAfterSeconds: 0 })),
}));
vi.mock("@/lib/turnstile", () => ({
  // Padrão = Turnstile DESLIGADO no servidor (como em local/test): o helper
  // real devolve true quando não há TURNSTILE_SECRET_KEY.
  verifyTurnstile: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/email", () => ({
  getEmailConfig: vi.fn(() => ({ from: { address: "noreply@example.com" } })),
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/tickets/repository", () => ({
  createTicket: vi.fn(),
  logTicketEvent: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/tickets/form-config", () => ({
  getTicketForm: vi.fn(() => ({
    enabled: true,
    codePrefix: "MF",
    notifyEmails: [],
    types: [{ value: "suporte", label: "Suporte" }],
    categories: [],
    brand: { name: "MyFamily", initial: "M", color: "#000", colorTo: "#111" },
  })),
}));
vi.mock("@/lib/tickets/email", () => ({
  renderTeamEmail: vi.fn(() => "<html></html>"),
  teamSubject: vi.fn(() => "assunto"),
}));
vi.mock("@/lib/marca/repository", () => ({
  getSpaceLogo: vi.fn().mockResolvedValue(null),
}));

import { createTicket } from "@/lib/tickets/repository";
import { verifyTurnstile } from "@/lib/turnstile";
import { rateLimit } from "@/lib/rate-limit";
import { sendEmail } from "@/lib/email";
import { POST } from "./route";

const createTicketMock = createTicket as unknown as ReturnType<typeof vi.fn>;
const verifyTurnstileMock = verifyTurnstile as unknown as ReturnType<
  typeof vi.fn
>;
const rateLimitMock = rateLimit as unknown as ReturnType<typeof vi.fn>;
const sendEmailMock = sendEmail as unknown as ReturnType<typeof vi.fn>;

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
  sendEmailMock.mockReset();
  sendEmailMock.mockResolvedValue(undefined);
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

  it("falha de SMTP NÃO desfaz o chamado — a pessoa recebe o código do mesmo jeito", async () => {
    sendEmailMock.mockRejectedValue(new Error("SMTP fora do ar"));

    const res = await POST(req(validBody()));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      ticket: { code: "MF-0001" },
    });
    expect(createTicketMock).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/chamados — nenhum e-mail ao solicitante na abertura (Fase B)", () => {
  it("abrir chamado NÃO envia e-mail para quem abriu", async () => {
    await POST(req(validBody()));

    // A equipe é avisada (precisa triar dentro do SLA); o solicitante não.
    // Um "recebemos seu chamado" agora treinaria a pessoa a ignorar a única
    // mensagem que importa — a da triagem.
    const destinatarios = sendEmailMock.mock.calls.map((c) => c[0].to);
    for (const to of destinatarios) {
      const lista = Array.isArray(to) ? to : [to];
      expect(lista).not.toContain("solicitante@example.com");
    }
  });

  it("o aviso à equipe continua saindo — sem ele o SLA de triagem corre no vazio", async () => {
    await POST(req(validBody()));

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0][0].replyTo).toBe(
      "solicitante@example.com",
    );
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
