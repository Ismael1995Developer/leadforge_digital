import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@backend/lib/auth-guard", () => ({ requireSessionAuth: vi.fn() }));
vi.mock("@backend/lib/telegram/link", () => ({
  generateTelegramLinkCode: vi.fn(),
}));

import { requireSessionAuth } from "@backend/lib/auth-guard";
import { generateTelegramLinkCode } from "@backend/lib/telegram/link";
import { POST } from "./route";

const requireSessionAuthMock = requireSessionAuth as unknown as ReturnType<
  typeof vi.fn
>;
const generateMock = generateTelegramLinkCode as unknown as ReturnType<
  typeof vi.fn
>;

beforeEach(() => {
  requireSessionAuthMock.mockReset();
  generateMock.mockReset();
  requireSessionAuthMock.mockResolvedValue({
    id: "user-1",
    role: "colaborador",
  });
  generateMock.mockResolvedValue({
    code: "123456",
    expiresAt: new Date("2026-08-20T12:10:00.000Z"),
  });
});

describe("POST /api/painel/conta/telegram/codigo", () => {
  it("gera o código pro userId da sessão, nunca por um id externo", async () => {
    await POST();
    expect(generateMock).toHaveBeenCalledWith("user-1");
  });

  it("devolve o código cru e a expiração — só nesta resposta", async () => {
    const res = await POST();
    const body = await res.json();
    expect(body).toEqual({
      code: "123456",
      expiresAt: "2026-08-20T12:10:00.000Z",
    });
  });

  it("sem sessão → erro tratado, nunca gera código", async () => {
    requireSessionAuthMock.mockRejectedValue(new Error("Não autenticado"));
    const res = await POST();
    expect(generateMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
