import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@backend/lib/auth-guard", () => ({ requireSessionAuth: vi.fn() }));
vi.mock("@backend/lib/telegram/link", () => ({ disconnectTelegram: vi.fn() }));

import { requireSessionAuth } from "@backend/lib/auth-guard";
import { disconnectTelegram } from "@backend/lib/telegram/link";
import { POST } from "./route";

const requireSessionAuthMock = requireSessionAuth as unknown as ReturnType<
  typeof vi.fn
>;
const disconnectMock = disconnectTelegram as unknown as ReturnType<
  typeof vi.fn
>;

beforeEach(() => {
  requireSessionAuthMock.mockReset();
  disconnectMock.mockReset();
  requireSessionAuthMock.mockResolvedValue({
    id: "user-1",
    role: "colaborador",
  });
  disconnectMock.mockResolvedValue(undefined);
});

describe("POST /api/painel/conta/telegram/desconectar", () => {
  it("desconecta pelo userId da sessão — nunca por um id vindo do corpo", async () => {
    await POST();
    expect(disconnectMock).toHaveBeenCalledWith("user-1");
  });

  it("sem sessão → erro tratado, nunca desconecta", async () => {
    requireSessionAuthMock.mockRejectedValue(new Error("Não autenticado"));
    const res = await POST();
    expect(disconnectMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
