import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/security/n8n-auth", () => ({
  requireN8nApiKey: vi.fn(),
  N8N_API_KEY_HEADER: "x-n8n-key",
}));
vi.mock("@backend/lib/telegram/link", () => ({
  consumeTelegramLinkCode: vi.fn(),
}));
vi.mock("@backend/lib/observability/logger", () => ({ logError: vi.fn() }));

import { requireN8nApiKey } from "@backend/lib/security/n8n-auth";
import { consumeTelegramLinkCode } from "@backend/lib/telegram/link";
import { logError } from "@backend/lib/observability/logger";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { POST } from "./route";

const requireKeyMock = requireN8nApiKey as unknown as ReturnType<typeof vi.fn>;
const consumeMock = consumeTelegramLinkCode as unknown as ReturnType<
  typeof vi.fn
>;
const logErrorMock = logError as unknown as ReturnType<typeof vi.fn>;

function req(body: unknown): NextRequest {
  return new NextRequest(
    "http://localhost/api/internal/notificacoes/telegram/vincular",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  requireKeyMock.mockReset();
  consumeMock.mockReset();
  logErrorMock.mockReset();
  requireKeyMock.mockReturnValue(undefined); // não lança = autorizado
});

describe("POST /api/internal/notificacoes/telegram/vincular", () => {
  it("8. sem X-N8N-Key (ou errado) → bloqueado, nunca consome o código", async () => {
    requireKeyMock.mockImplementation(() => {
      throw new UnauthorizedError();
    });

    const res = await POST(req({ code: "123456", chatId: "1" }));

    expect(res.status).toBe(401);
    expect(consumeMock).not.toHaveBeenCalled();
  });

  it("corpo inválido → 400, nunca consome o código", async () => {
    const res = await POST(req({ code: "abc", chatId: "1" }));
    expect(res.status).toBe(400);
    expect(consumeMock).not.toHaveBeenCalled();
  });

  it("nunca aceita/repassa um userId do corpo — só code e chatId chegam à lib", async () => {
    consumeMock.mockResolvedValue({ success: true });
    await POST(req({ code: "123456", chatId: "1", userId: "outro-usuario" }));
    expect(consumeMock).toHaveBeenCalledWith("123456", "1");
    expect(consumeMock).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it("sucesso → 200 { ok: true }", async () => {
    consumeMock.mockResolvedValue({ success: true });
    const res = await POST(req({ code: "123456", chatId: "1" }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true });
  });

  it.each([
    ["invalid", 400],
    ["expired", 400],
    ["used", 409],
    ["rate_limited", 429],
    ["chat_already_linked", 409],
  ] as const)(
    "reason '%s' → HTTP %i, evento esperado (nunca ERROR técnico)",
    async (reason, expectedStatus) => {
      consumeMock.mockResolvedValue({ success: false, reason });
      const res = await POST(req({ code: "123456", chatId: "1" }));
      const body = await res.json();
      expect(res.status).toBe(expectedStatus);
      expect(body).toEqual({ ok: false, reason });
      expect(logErrorMock).not.toHaveBeenCalled();
    },
  );

  it("falha técnica de verdade (lib lança) → 500 + log com scope/action corretos, sem código/chatId no log", async () => {
    consumeMock.mockRejectedValue(new Error("conexão com o banco caiu"));
    const res = await POST(req({ code: "123456", chatId: "999888777" }));
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toEqual({ ok: false, error: "Erro interno do servidor." });
    expect(logErrorMock).toHaveBeenCalledTimes(1);
    const logCall = logErrorMock.mock.calls[0][0];
    expect(logCall.scope).toBe("notificacoes");
    expect(logCall.action).toBe("telegram-link");
    const serialized = JSON.stringify(logCall);
    expect(serialized).not.toContain("123456");
    expect(serialized).not.toContain("999888777");
  });
});
