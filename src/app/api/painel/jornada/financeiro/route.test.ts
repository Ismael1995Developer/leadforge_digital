/**
 * Teste de permissão do relatório financeiro da Jornada (Fase 9.3B, com o
 * hardening que subiu a barra pra Administrador Master) — item de teste
 * obrigatório #11: usuário comum não acessa custo. O relatório sempre traz
 * custo/hora INDIVIDUAL (byUser/totals), por isso exige `requireMasterAdmin`
 * — nem colaborador nem admin comum (não-master) passam.
 * `requireMasterAdmin`/`getJornadaFinanceReport` mockados — não precisa de
 * Postgres (a apuração em si é coberta em report.integration.test.ts /
 * repository.integration.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/auth-guard", () => ({ requireMasterAdmin: vi.fn() }));
vi.mock("@backend/lib/jornada/finance/report", () => ({
  getJornadaFinanceReport: vi.fn(),
}));

import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { getJornadaFinanceReport } from "@backend/lib/jornada/finance/report";
import { ForbiddenError } from "@backend/lib/api";
import { GET } from "./route";

const requireMasterAdminMock = requireMasterAdmin as unknown as ReturnType<
  typeof vi.fn
>;
const reportMock = getJornadaFinanceReport as unknown as ReturnType<
  typeof vi.fn
>;

function req(qs: string): NextRequest {
  return new NextRequest(`http://localhost/api/painel/jornada/financeiro${qs}`);
}

beforeEach(() => {
  requireMasterAdminMock.mockReset();
  reportMock.mockReset();
});

describe("GET /api/painel/jornada/financeiro — permissões (Fase 9.3B hardening)", () => {
  it("11. colaborador comum recebe 403 e nunca chega a calcular o relatório financeiro", async () => {
    requireMasterAdminMock.mockRejectedValue(new ForbiddenError());

    const res = await GET(req("?from=2026-01-01&to=2026-01-31"));

    expect(res.status).toBe(403);
    expect(reportMock).not.toHaveBeenCalled();
  });

  it("admin comum (não-master) TAMBÉM recebe 403 — custo individual exige master admin", async () => {
    // requireMasterAdmin() lança ForbiddenError pra qualquer sessão sem a
    // flag isMasterAdmin — inclusive um admin "normal" (role === 'admin').
    requireMasterAdminMock.mockRejectedValue(new ForbiddenError());

    const res = await GET(req("?from=2026-01-01&to=2026-01-31"));

    expect(res.status).toBe(403);
    expect(reportMock).not.toHaveBeenCalled();
  });

  it("master admin autenticado recebe o relatório calculado", async () => {
    requireMasterAdminMock.mockResolvedValue({
      id: "master-1",
      role: "admin",
    });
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

  it("from/to ausentes → 400 antes de exigir master admin ou calcular", async () => {
    requireMasterAdminMock.mockResolvedValue({ id: "master-1", role: "admin" });

    const res = await GET(req(""));

    expect(res.status).toBe(400);
    expect(reportMock).not.toHaveBeenCalled();
  });
});
