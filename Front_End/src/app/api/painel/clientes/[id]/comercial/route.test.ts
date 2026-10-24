import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/auth-guard", () => ({
  requireAuth: vi.fn(),
}));
vi.mock("@backend/lib/clientes/comercial", () => ({
  getClientOverview: vi.fn(),
  listClientDeals: vi.fn(),
  listClientProposals: vi.fn(),
  listClientContracts: vi.fn(),
  listClientInvoices: vi.fn(),
  listClientTasks: vi.fn(),
  listClientMeetings: vi.fn(),
}));

import { requireAuth } from "@backend/lib/auth-guard";
import * as comercial from "@backend/lib/clientes/comercial";
import { GET } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;

function req(query = ""): NextRequest {
  return new NextRequest(
    `http://localhost/api/painel/clientes/client-1/comercial${query}`,
  );
}

const params = { params: Promise.resolve({ id: "client-1" }) };

beforeEach(() => {
  vi.clearAllMocks();
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  vi.mocked(comercial.getClientOverview).mockResolvedValue({
    client: {
      id: "client-1",
      status: "ACTIVE",
      billingBlocked: false,
      billingBlockedAt: null,
    },
    deal: { current: null, kind: null },
    proposal: { current: null, ambiguous: false },
    contract: { current: null },
    financeiro: {
      emAberto: 0,
      vencido: 0,
      pagoAcumulado: 0,
      proximaCobranca: null,
    },
    operacional: { tasksAbertas: 0, proximaTask: null, meeting: null },
  });
  const paginated = { items: [], page: 1, pageSize: 20, total: 0 };
  vi.mocked(comercial.listClientDeals).mockResolvedValue(paginated);
  vi.mocked(comercial.listClientProposals).mockResolvedValue(paginated);
  vi.mocked(comercial.listClientContracts).mockResolvedValue(paginated);
  vi.mocked(comercial.listClientInvoices).mockResolvedValue(paginated);
  vi.mocked(comercial.listClientTasks).mockResolvedValue(paginated);
  vi.mocked(comercial.listClientMeetings).mockResolvedValue(paginated);
});

describe("GET /api/painel/clientes/[id]/comercial", () => {
  it("sem query → default section=overview, page=1", async () => {
    const res = await GET(req(), params);
    expect(res.status).toBe(200);
    expect(comercial.getClientOverview).toHaveBeenCalledWith("client-1");
  });

  it("section=deals&page=2 → despacha pra listClientDeals com a página certa", async () => {
    const res = await GET(req("?section=deals&page=2"), params);
    expect(res.status).toBe(200);
    expect(comercial.listClientDeals).toHaveBeenCalledWith("client-1", 2);
  });

  it.each([
    ["proposals", "listClientProposals"],
    ["contracts", "listClientContracts"],
    ["invoices", "listClientInvoices"],
    ["tasks", "listClientTasks"],
    ["meetings", "listClientMeetings"],
  ] as const)("section=%s → despacha pra %s", async (section, fnName) => {
    await GET(req(`?section=${section}`), params);
    expect(comercial[fnName]).toHaveBeenCalledWith("client-1", 1);
  });

  it("section desconhecida (fora do allowlist) → 400, nunca chama nenhum serviço", async () => {
    const res = await GET(req("?section=drop-table"), params);
    expect(res.status).toBe(400);
    expect(comercial.getClientOverview).not.toHaveBeenCalled();
  });

  it("page inválida (0, negativa, não-numérica) → 400", async () => {
    for (const page of ["0", "-1", "abc"]) {
      const res = await GET(req(`?page=${page}`), params);
      expect(res.status).toBe(400);
    }
  });

  it("10. page acima do limite (resource abuse em paginação offset) → 400, nunca chama o serviço", async () => {
    const res = await GET(req("?section=tasks&page=1001"), params);
    expect(res.status).toBe(400);
    expect(comercial.listClientTasks).not.toHaveBeenCalled();
  });

  it("10b. page no limite exato (1000) → aceito normalmente", async () => {
    const res = await GET(req("?section=tasks&page=1000"), params);
    expect(res.status).toBe(200);
    expect(comercial.listClientTasks).toHaveBeenCalledWith("client-1", 1000);
  });

  it("sem sessão autenticada → erro tratado, nunca chama o serviço", async () => {
    requireAuthMock.mockRejectedValue(new Error("Não autenticado"));
    const res = await GET(req(), params);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(comercial.getClientOverview).not.toHaveBeenCalled();
  });

  it("Client não encontrado (NotFoundError do serviço) → 404", async () => {
    const { NotFoundError } = await import("@backend/lib/api-errors");
    vi.mocked(comercial.getClientOverview).mockRejectedValue(
      new NotFoundError("Cliente não encontrado."),
    );
    const res = await GET(req(), params);
    expect(res.status).toBe(404);
  });
});
