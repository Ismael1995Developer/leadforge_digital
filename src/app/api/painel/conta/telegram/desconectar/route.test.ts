import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@/lib/telegram/link", () => ({ disconnectTelegram: vi.fn() }));

import { requireAuth } from "@/lib/auth-guard";
import { disconnectTelegram } from "@/lib/telegram/link";
import { POST } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const disconnectMock = disconnectTelegram as unknown as ReturnType<
  typeof vi.fn
>;

beforeEach(() => {
  requireAuthMock.mockReset();
  disconnectMock.mockReset();
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  disconnectMock.mockResolvedValue(undefined);
});

describe("POST /api/painel/conta/telegram/desconectar", () => {
  it("desconecta pelo userId da sessão — nunca por um id vindo do corpo", async () => {
    await POST();
    expect(disconnectMock).toHaveBeenCalledWith("user-1");
  });

  it("sem sessão → erro tratado, nunca desconecta", async () => {
    requireAuthMock.mockRejectedValue(new Error("Não autenticado"));
    const res = await POST();
    expect(disconnectMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
