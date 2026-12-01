/**
 * POST /api/auth/recuperar (rota PÚBLICA) — limite de e-mails de redefinição.
 * O limite por IP sozinho não bastava: trocando de IP dava pra disparar
 * quantos e-mails quisesse para a mesma conta. Rate limit real (em memória);
 * banco, token e envio mockados — nunca chega ao SMTP.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/prisma", () => ({
  prisma: { user: { findUnique: vi.fn() } },
}));
vi.mock("@backend/lib/auth/reset", () => ({
  createResetToken: vi.fn().mockResolvedValue("token-de-teste"),
}));
vi.mock("@backend/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn().mockResolvedValue({ success: true }),
}));

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email";
import { POST } from "./route";

const findUniqueMock = prisma.user.findUnique as unknown as ReturnType<
  typeof vi.fn
>;
const sendEmailMock = sendEmail as unknown as ReturnType<typeof vi.fn>;

let ipSeq = 0;
function req(email: string): NextRequest {
  ipSeq += 1;
  return new NextRequest("http://localhost/api/auth/recuperar", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      // IP diferente a cada pedido: o limite por IP nunca dispara aqui.
      // SEC-009: vale o X-Real-IP gravado pelo proxy, não o CF-Connecting-IP.
      "x-real-ip": `203.0.113.${ipSeq}`,
    },
    body: JSON.stringify({ email }),
  });
}

// SEC-009: restaura o contrato do proxy do setup (não vaza para outro arquivo).
const previousTrustedProxy = process.env.TRUSTED_PROXY;
afterAll(() => {
  if (previousTrustedProxy === undefined) delete process.env.TRUSTED_PROXY;
  else process.env.TRUSTED_PROXY = previousTrustedProxy;
});

beforeEach(() => {
  process.env.TRUSTED_PROXY = "cloudflare";
  process.env.NEXT_PUBLIC_BASE_URL = "https://leadforgedigital.com.br";
  sendEmailMock.mockClear();
  findUniqueMock.mockReset();
});

describe("recuperar senha — limite por e-mail", () => {
  it("trocar de IP não passa de 3 e-mails por hora para a mesma conta", async () => {
    findUniqueMock.mockResolvedValue({
      id: "u1",
      email: "alvo@example.com",
    });

    for (let i = 0; i < 5; i++) {
      const res = await POST(req("Alvo@Example.com"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    }
    expect(sendEmailMock).toHaveBeenCalledTimes(3);
    const html = String(sendEmailMock.mock.calls[0]?.[0].html ?? "");
    expect(html).toContain(
      "https://leadforgedigital.com.br/redefinir-senha?token=",
    );
    expect(html).not.toContain("http://localhost");
  });

  it("e-mail inexistente consome o limite igual — a resposta não revela nada", async () => {
    findUniqueMock.mockResolvedValue(null);

    for (let i = 0; i < 4; i++) {
      const res = await POST(req("ninguem@example.com"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    }
    // A 4ª nem chega a consultar o banco: o limite vale antes da busca.
    expect(findUniqueMock).toHaveBeenCalledTimes(3);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });
});
