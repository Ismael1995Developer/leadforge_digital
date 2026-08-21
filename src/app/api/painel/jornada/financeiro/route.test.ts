/**
 * Teste de permissão do relatório financeiro da Jornada (Fase 9.3B) —
 * item de teste obrigatório #11: usuário comum não acessa custo/faturável.
 * `requireAdmin` e `getJornadaFinanceReport` mockados — não precisa de
 * Postgres (a apuração em si é coberta em report.integration.test.ts /
 * repository.integration.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth-guard", () => ({ requireAdmin: vi.fn() }));
vi.mock("@/lib/jornada/finance/report", () => ({
  getJornadaFinanceReport: vi.fn(),
}));

import { requireAdmin } from "@/lib/auth-guard";
import { getJornadaFinanceReport } from "@/lib/jornada/finance/report";
import { ForbiddenError } from "@/lib/api";
import { GET } from "./route";

const requireAdminMock = requireAdmin as unknown as ReturnType<typeof vi.fn>;
const reportMock = getJornadaFinanceReport as unknown as ReturnType<
  typeof vi.fn
>;

function req(qs: string): NextRequest {
  return new NextRequest(`http://localhost/api/painel/jornada/financeiro${qs}`);
}

beforeEach(() => {
  requireAdminMock.mockReset();
  reportMock.mockReset();
});

describe("GET /api/painel/jornada/financeiro — permissões (Fase 9.3B)", () => {
  it("11. colaborador comum (não-admin) recebe 403 e nunca chega a calcular o relatório financeiro", async () => {
    requireAdminMock.mockRejectedValue(new ForbiddenError());

    const res = await GET(req("?from=2026-01-01&to=2026-01-31"));

    expect(res.status).toBe(403);
    expect(reportMock).not.toHaveBeenCalled();
  });

  it("admin autenticado recebe o relatório calculado", async () => {
    requireAdminMock.mockResolvedValue({ id: "admin-1", role: "admin" });
    reportMock.mockResolvedValue({
      from: "2026-01-01",
      to: "2026-01-31",
      totals: {
        regularSeconds: 0,
        overtimeSeconds: 0,
        unclassifiedSeconds: 0,
        laborCostCents: 0,
        billableAmountCents: 0,
        grossMarginCents: 0,
      },
      byUser: [],
      byTask: [],
      byClient: [],
      byContract: [],
    });

    const res = await GET(req("?from=2026-01-01&to=2026-01-31"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.report.from).toBe("2026-01-01");
    expect(reportMock).toHaveBeenCalledWith(
      "2026-01-01",
      "2026-01-31",
      undefined,
    );
  });

  it("from/to ausentes → 400 antes de exigir admin ou calcular", async () => {
    requireAdminMock.mockResolvedValue({ id: "admin-1", role: "admin" });

    const res = await GET(req(""));

    expect(res.status).toBe(400);
    expect(reportMock).not.toHaveBeenCalled();
  });
});
