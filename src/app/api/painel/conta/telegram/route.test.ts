import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@/lib/telegram/link", () => ({ getTelegramLinkStatus: vi.fn() }));

import { requireAuth } from "@/lib/auth-guard";
import { getTelegramLinkStatus } from "@/lib/telegram/link";
import { GET } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const statusMock = getTelegramLinkStatus as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  requireAuthMock.mockReset();
  statusMock.mockReset();
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  statusMock.mockResolvedValue({ status: "NOT_CONNECTED" });
});

describe("GET /api/painel/conta/telegram", () => {
  it("consulta o status pelo userId da sessão, nunca por um id externo", async () => {
    await GET();
    expect(statusMock).toHaveBeenCalledWith("user-1");
  });

  it("devolve o status no formato esperado, sem chatId", async () => {
    statusMock.mockResolvedValue({
      status: "PENDING",
      expiresAt: "2026-08-20T12:10:00.000Z",
    });
    const res = await GET();
    const body = await res.json();
    expect(body).toEqual({
      status: "PENDING",
      expiresAt: "2026-08-20T12:10:00.000Z",
    });
    expect(body).not.toHaveProperty("chatId");
    expect(body).not.toHaveProperty("telegramChatId");
  });

  it("sem sessão → erro tratado, nunca consulta o status", async () => {
    requireAuthMock.mockRejectedValue(new Error("Não autenticado"));
    const res = await GET();
    expect(statusMock).not.toHaveBeenCalled();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
