/**
 * Testes de segurança de POST /api/email/send (Etapa 3.0A — hardening +
 * ajuste de menor privilégio).
 *
 * "contact" (formulário público do site) continua sem sessão — ganhou rate
 * limit por IP, validação de formato server-side e escaping de HTML (ver
 * lib/email/sender.test.ts para os casos de escaping em si). "notification"
 * e "custom" exigem `requireAdmin()` — nenhum dos dois tem consumidor
 * legítimo hoje que precise de menos que admin — + rate limit por
 * usuário+IP: nunca mais utilizáveis anonimamente, nem por um colaborador
 * comum, como relay de SMTP.
 *
 * SMTP é mockado (`@backend/lib/email`) — nenhum e-mail real é disparado.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { UnauthorizedError, ForbiddenError } from "@backend/lib/api-errors";

vi.mock("@backend/lib/auth-guard", () => ({
  requireAdmin: vi.fn(),
}));
vi.mock("@backend/lib/rate-limit", () => ({
  rateLimit: vi.fn(() => ({ ok: true, retryAfterSeconds: 0 })),
}));
vi.mock("@backend/lib/email", () => ({
  sendEmail: vi.fn(),
  emailTemplates: {
    contactForm: vi.fn(() => "<html>contactForm</html>"),
    contactConfirmation: vi.fn(() => "<html>contactConfirmation</html>"),
  },
  validateEmailConfig: vi.fn(() => ({ valid: true })),
}));
vi.mock("@backend/lib/env", () => ({
  getEnvFileName: vi.fn(() => ".env.local"),
}));
vi.mock("@backend/lib/tracking/metaCapi", () => ({
  sendMetaCapiLeadEvent: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@backend/lib/clientes/repository", () => ({
  findOrCreatePublicClient: vi.fn(),
}));
vi.mock("@backend/lib/crm/pipelines/repository", () => ({
  getDefaultPipeline: vi.fn(),
}));
vi.mock("@backend/lib/provaSocial/repository", () => ({
  getNotifyEmailOnContact: vi.fn().mockResolvedValue(false),
}));
vi.mock("@backend/lib/prisma", () => ({
  prisma: { deal: { create: vi.fn() } },
}));

import { requireAdmin } from "@backend/lib/auth-guard";
import { rateLimit } from "@backend/lib/rate-limit";
import { sendEmail } from "@backend/lib/email";
import { findOrCreatePublicClient } from "@backend/lib/clientes/repository";
import { getDefaultPipeline } from "@backend/lib/crm/pipelines/repository";
import { prisma } from "@backend/lib/prisma";
import { POST } from "./route";

const requireAdminMock = requireAdmin as unknown as ReturnType<typeof vi.fn>;
const rateLimitMock = rateLimit as unknown as ReturnType<typeof vi.fn>;
const sendEmailMock = sendEmail as unknown as ReturnType<typeof vi.fn>;
const findOrCreatePublicClientMock =
  findOrCreatePublicClient as unknown as ReturnType<typeof vi.fn>;
const getDefaultPipelineMock = getDefaultPipeline as unknown as ReturnType<
  typeof vi.fn
>;
const dealCreateMock = prisma.deal.create as unknown as ReturnType<
  typeof vi.fn
>;

function req(body: unknown, ip = "1.2.3.4"): NextRequest {
  return new NextRequest("http://localhost/api/email/send", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  requireAdminMock.mockReset();
  rateLimitMock.mockReset();
  sendEmailMock.mockReset();
  findOrCreatePublicClientMock.mockReset();
  getDefaultPipelineMock.mockReset();
  dealCreateMock.mockReset();

  rateLimitMock.mockReturnValue({ ok: true, retryAfterSeconds: 0 });
  requireAdminMock.mockResolvedValue({ id: "admin-1", role: "admin" });
  sendEmailMock.mockResolvedValue({ success: true, messageId: "msg-1" });
  findOrCreatePublicClientMock.mockResolvedValue({
    client: { id: "client-1" },
  });
  getDefaultPipelineMock.mockResolvedValue({
    id: "pipeline-1",
    stages: [{ id: "stage-1", isInitial: true }],
  });
  dealCreateMock.mockResolvedValue({ id: "deal-1" });
});

const validContact = {
  type: "contact",
  data: {
    nome: "Visitante Teste",
    email: "visitante@example.com",
    telefone: "11999998888",
    servico: "sites",
    mensagem: "Quero um orçamento para meu site institucional.",
  },
};

describe("POST /api/email/send — tipo 'contact' (público, formulário do site)", () => {
  it("10. consumidor legítimo (formulário do site) continua funcionando", async () => {
    const res = await POST(req(validContact));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.dealId).toBe("deal-1");
    expect(findOrCreatePublicClientMock).toHaveBeenCalledWith(
      expect.objectContaining({ email: "visitante@example.com" }),
    );
  });

  it("4. rate limit por IP → 429, nunca chega a criar Deal", async () => {
    rateLimitMock.mockReturnValue({ ok: false, retryAfterSeconds: 42 });

    const res = await POST(req(validContact));

    expect(res.status).toBe(429);
    expect(dealCreateMock).not.toHaveBeenCalled();
  });

  it("5. e-mail inválido é rejeitado (400), nunca cria Deal", async () => {
    const res = await POST(
      req({
        ...validContact,
        data: { ...validContact.data, email: "não-é-um-email" },
      }),
    );

    expect(res.status).toBe(400);
    expect(dealCreateMock).not.toHaveBeenCalled();
  });

  it("6. campo curto (nome) com CR/LF é rejeitado — nunca quebra o template/injeta cabeçalho", async () => {
    const res = await POST(
      req({
        ...validContact,
        data: {
          ...validContact.data,
          nome: "Visitante\r\nBcc: alguem@evil.com",
        },
      }),
    );

    expect(res.status).toBe(400);
    expect(dealCreateMock).not.toHaveBeenCalled();
  });

  it("7. mensagem excedendo o limite de tamanho é rejeitada", async () => {
    const res = await POST(
      req({
        ...validContact,
        data: { ...validContact.data, mensagem: "a".repeat(6000) },
      }),
    );

    expect(res.status).toBe(400);
    expect(dealCreateMock).not.toHaveBeenCalled();
  });

  it("9. tenantId/space/dealId injetados no body não alteram o contexto — sempre leadforge/marketing", async () => {
    await POST(
      req({
        ...validContact,
        tenantId: "outro-tenant",
        space: "outro-space",
        dealId: "deal-arbitrario",
        clientId: "client-arbitrario",
      }),
    );

    expect(dealCreateMock).toHaveBeenCalledTimes(1);
    const [{ data: dealData }] = dealCreateMock.mock.calls[0];
    expect(dealData.tenantId).toBe("leadforge");
    expect(dealData.space).toBe("marketing");
    expect(dealData).not.toHaveProperty("dealId");
    expect(getDefaultPipelineMock).toHaveBeenCalledWith(
      "leadforge",
      "marketing",
    );
  });
});

describe("POST /api/email/send — tipos 'notification'/'custom' (painel, nunca anônimo)", () => {
  const validNotification = {
    type: "notification",
    to: "destino@example.com",
    subject: "Aviso",
    html: "<p>Olá</p>",
  };
  const validCustom = {
    type: "custom",
    to: "destino@example.com",
    subject: "Mensagem livre",
    html: "<p>Conteúdo livre</p>",
  };

  it("1. anônimo (sessão ausente) → 401 para 'notification', sendEmail nunca chamado", async () => {
    requireAdminMock.mockRejectedValue(new UnauthorizedError());

    const res = await POST(req(validNotification));

    expect(res.status).toBe(401);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("1b. anônimo (sessão ausente) → 401 para 'custom', sendEmail nunca chamado", async () => {
    requireAdminMock.mockRejectedValue(new UnauthorizedError());

    const res = await POST(req(validCustom));

    expect(res.status).toBe(401);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("3. autenticado NÃO-admin → 'notification' bloqueia (403), sendEmail nunca chamado (menor privilégio: nenhum consumidor legítimo hoje precisa de menos que admin)", async () => {
    requireAdminMock.mockRejectedValue(new ForbiddenError());

    const res = await POST(req(validNotification));

    expect(res.status).toBe(403);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("3b. autenticado NÃO-admin → 'custom' bloqueia (403), sendEmail nunca chamado (mesmo comportamento de antes — mantido)", async () => {
    requireAdminMock.mockRejectedValue(new ForbiddenError());

    const res = await POST(req(validCustom));

    expect(res.status).toBe(403);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("2. admin → 'notification' permitido, envia normalmente", async () => {
    const res = await POST(req(validNotification));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
  });

  it("2b. admin → 'custom' permitido, envia normalmente", async () => {
    const res = await POST(req(validCustom));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
  });

  it("4. rate limit por usuário+IP → 429, sendEmail nunca chamado", async () => {
    rateLimitMock.mockReturnValue({ ok: false, retryAfterSeconds: 120 });

    const res = await POST(req(validNotification));

    expect(res.status).toBe(429);
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(requireAdminMock).toHaveBeenCalled(); // autorização roda ANTES do rate limit
  });

  it("5. destinatário com formato inválido é rejeitado (400)", async () => {
    const res = await POST(
      req({ ...validNotification, to: "isso-não-é-email" }),
    );

    expect(res.status).toBe(400);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("6. subject com CR/LF é rejeitado (400) — bloqueia injeção de cabeçalho SMTP", async () => {
    const res = await POST(
      req({
        ...validNotification,
        subject: "Aviso normal\r\nBcc: alguem@evil.com",
      }),
    );

    expect(res.status).toBe(400);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("7. payload de HTML excedendo o limite de tamanho é rejeitado (400)", async () => {
    const res = await POST(
      req({ ...validNotification, html: "<p>" + "a".repeat(300_000) + "</p>" }),
    );

    expect(res.status).toBe(400);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("8. tentativa de enviar 'from'/credenciais/headers arbitrários no body não chega a sendEmail", async () => {
    await POST(
      req({
        ...validCustom,
        from: "spoofed@attacker.com",
        smtpUser: "roubado",
        smtpPass: "roubado",
        headers: { "X-Injected": "1" },
      }),
    );

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const [options] = sendEmailMock.mock.calls[0];
    expect(options).not.toHaveProperty("from");
    expect(options).not.toHaveProperty("smtpUser");
    expect(options).not.toHaveProperty("smtpPass");
    expect(options).not.toHaveProperty("headers");
  });

  it("9. tenantId/space no body não têm nenhum efeito (rota não os usa para notification/custom)", async () => {
    const res = await POST(
      req({
        ...validNotification,
        tenantId: "outro-tenant",
        space: "outro-space",
      }),
    );

    expect(res.status).toBe(200);
    // A própria sessão resolvida por requireAdmin() é o único contexto
    // usado (chave do rate limit) — nada do body altera isso.
    expect(rateLimitMock).toHaveBeenCalledWith(
      expect.stringContaining("admin-1"),
      expect.any(Number),
      expect.any(Number),
    );
  });
});
