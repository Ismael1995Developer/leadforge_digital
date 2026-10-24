import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// O guard tem suíte própria (tenant/ownership.integration). Aqui ele é
// simulado: este arquivo testa o comportamento da ROTA, não a autorização.
vi.mock("@backend/lib/tenant/ownership", () => ({
  requireTenantAdmin: vi.fn(),
}));
vi.mock("@backend/lib/precifica/repository", () => ({
  getPricingSettings: vi.fn(),
  updatePricingSettings: vi.fn(),
}));
vi.mock("@backend/lib/precifica/versioning", () => ({
  recalculateAllPrices: vi.fn(),
}));
vi.mock("@backend/lib/observability/logger", () => ({
  logError: vi.fn(),
}));

import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { updatePricingSettings } from "@backend/lib/precifica/repository";
import { recalculateAllPrices } from "@backend/lib/precifica/versioning";
import { logError } from "@backend/lib/observability/logger";
import { PUT } from "./route";

const requireAdminMock = requireTenantAdmin as unknown as ReturnType<
  typeof vi.fn
>;
const updateMock = updatePricingSettings as unknown as ReturnType<typeof vi.fn>;
const recalcMock = recalculateAllPrices as unknown as ReturnType<typeof vi.fn>;
const logErrorMock = logError as unknown as ReturnType<typeof vi.fn>;

const VALID_SETTINGS = {
  id: "settings-1",
  tenantId: "leadforge",
  space: "marketing",
  productiveHoursMonth: 160,
  defaultMargin: 0.3,
  minimumMargin: 0.15,
  operationalReserve: 0.05,
  defaultTaxRate: 0.08,
  defaultCommission: 0.02,
  roundingMode: "MULT_5",
  roundingRule: null,
  updatedById: "user-1",
  updatedAt: new Date().toISOString(),
};

function validBody() {
  return {
    productiveHoursMonth: 160,
    defaultMargin: 0.3,
    minimumMargin: 0.15,
    operationalReserve: 0.05,
    defaultTaxRate: 0.08,
    defaultCommission: 0.02,
    roundingMode: "MULT_5",
  };
}

function req(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/painel/precifica/settings", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  requireAdminMock.mockReset();
  updateMock.mockReset();
  recalcMock.mockReset();
  logErrorMock.mockReset();

  requireAdminMock.mockResolvedValue({
    user: { id: "user-1", role: "admin" },
    tenantId: "leadforge",
    master: false,
    owner: true,
    crossTenant: false,
  });
  updateMock.mockResolvedValue(VALID_SETTINGS);
  logErrorMock.mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("PUT /api/painel/precifica/settings — observabilidade do recálculo (Fase 7.9E)", () => {
  it("1. recalculateAllPrices rejeita (falha sistêmica) → 200 preservado, recalc zerado, exatamente 1 ERROR", async () => {
    recalcMock.mockRejectedValue(new Error("banco fora do ar"));

    const res = await PUT(req(validBody()));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.recalc).toEqual({ checked: 0, changed: 0, errors: 0 });

    expect(logErrorMock).toHaveBeenCalledTimes(1);
    const input = logErrorMock.mock.calls[0][0];
    expect(input.scope).toBe("financeiro");
    expect(input.action).toBe("price-recalculation");
    expect(input.space).toBe("marketing");
  });

  it("2. sucesso normal → nenhum ERROR", async () => {
    recalcMock.mockResolvedValue({ checked: 10, changed: 3, errors: 0 });

    const res = await PUT(req(validBody()));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.recalc).toEqual({ checked: 10, changed: 3, errors: 0 });
    expect(logErrorMock).not.toHaveBeenCalled();
  });

  it("3. resultado normal com errors > 0 (falha por serviço, função não rejeitou) → NÃO gera ERROR sistêmico", async () => {
    recalcMock.mockResolvedValue({ checked: 10, changed: 2, errors: 3 });

    const res = await PUT(req(validBody()));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.recalc.errors).toBe(3);
    expect(logErrorMock).not.toHaveBeenCalled();
  });

  it("4. falha do próprio logger (logError rejeita) não altera a resposta original", async () => {
    recalcMock.mockRejectedValue(new Error("falha simulada"));
    logErrorMock.mockRejectedValue(new Error("logger indisponível"));

    const res = await PUT(req(validBody()));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.recalc).toEqual({ checked: 0, changed: 0, errors: 0 });
  });

  it("5. metadata do ERROR não inclui parâmetros de precificação nem payload bruto", async () => {
    recalcMock.mockRejectedValue(new Error("falha simulada"));

    await PUT(req(validBody()));

    expect(logErrorMock).toHaveBeenCalledTimes(1);
    const serialized = JSON.stringify(logErrorMock.mock.calls[0][0]);
    expect(serialized).not.toContain("defaultMargin");
    expect(serialized).not.toContain("0.3");
  });
});
