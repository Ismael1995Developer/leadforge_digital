/**
 * Teste de permissão de POST /custo-hora (Fase 9.3B hardening) — admin comum
 * (não-master) não acessa LaborCostRate, nem pra leitura nem pra escrita.
 * `requireMasterAdmin`/`setLaborCostRate` mockados — não precisa de Postgres
 * (a vigência/lock em si é coberta em repository.integration.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/auth-guard", () => ({ requireMasterAdmin: vi.fn() }));
vi.mock("@backend/lib/jornada/finance/repository", () => ({
  setLaborCostRate: vi.fn(),
}));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
}));

import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { setLaborCostRate } from "@backend/lib/jornada/finance/repository";
import { ForbiddenError } from "@backend/lib/api";
import { POST } from "./route";

const requireMasterAdminMock = requireMasterAdmin as unknown as ReturnType<
  typeof vi.fn
>;
const setRateMock = setLaborCostRate as unknown as ReturnType<typeof vi.fn>;

function req(body: unknown): NextRequest {
  return new NextRequest(
    "http://localhost/api/painel/jornada/financeiro/custo-hora",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

function validBody() {
  return {
    userId: "user-1",
    costCentsPerHour: 3000,
    overtimeMultiplierBasisPoints: null,
    effectiveFrom: "2026-01-01T00:00:00.000Z",
  };
}

beforeEach(() => {
  requireMasterAdminMock.mockReset();
  setRateMock.mockReset();
});

describe("POST /api/painel/jornada/financeiro/custo-hora — permissões (Fase 9.3B hardening)", () => {
  it("admin comum (não-master) recebe 403 e nunca chega a gravar a taxa", async () => {
    requireMasterAdminMock.mockRejectedValue(new ForbiddenError());

    const res = await POST(req(validBody()));

    expect(res.status).toBe(403);
    expect(setRateMock).not.toHaveBeenCalled();
  });

  it("master admin autenticado consegue definir a taxa", async () => {
    requireMasterAdminMock.mockResolvedValue({ id: "master-1", role: "admin" });
    setRateMock.mockResolvedValue({
      id: "rate-1",
      tenantId: "leadforge",
      space: "marketing",
      userId: "user-1",
      costCentsPerHour: 3000,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: "2026-01-01T00:00:00.000Z",
      effectiveTo: null,
      createdById: "master-1",
      createdAt: "2026-01-01T00:00:00.000Z",
    });

    const res = await POST(req(validBody()));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.rate.id).toBe("rate-1");
    expect(setRateMock).toHaveBeenCalledTimes(1);
  });
});
