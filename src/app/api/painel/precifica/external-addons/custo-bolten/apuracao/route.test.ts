import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/ownership", () => ({
  requireTenantAdmin: vi.fn(),
}));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
}));
vi.mock("@backend/lib/auditoria/repository", () => ({
  recordActivity: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@backend/lib/external-addons/bolten-cost-accrual-repository", () => ({
  closeBoltenCompetence: vi.fn(),
  reconcileBoltenCompetence: vi.fn(),
  getCompetenceReport: vi.fn(),
}));

import { ForbiddenError } from "@backend/lib/api-errors";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { recordActivity } from "@backend/lib/auditoria/repository";
import {
  closeBoltenCompetence,
  getCompetenceReport,
  reconcileBoltenCompetence,
} from "@backend/lib/external-addons/bolten-cost-accrual-repository";
import { GET, POST } from "./route";

const URL =
  "http://localhost/api/painel/precifica/external-addons/custo-bolten/apuracao";
const post = (body: unknown) =>
  POST(new NextRequest(URL, { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireTenantAdmin).mockResolvedValue({
    tenantId: "leadforge",
    user: { id: "u1", name: "Admin" },
  } as never);
});

describe("/custo-bolten/apuracao", () => {
  it("quem não é admin recebe 403 e nada é lido nem gravado", async () => {
    vi.mocked(requireTenantAdmin).mockRejectedValue(new ForbiddenError());

    expect((await GET(new NextRequest(URL))).status).toBe(403);
    expect(
      (await post({ action: "close", competence: "2026-10" })).status,
    ).toBe(403);
    expect(getCompetenceReport).not.toHaveBeenCalled();
    expect(closeBoltenCompetence).not.toHaveBeenCalled();
    expect(reconcileBoltenCompetence).not.toHaveBeenCalled();
  });

  it("tenant e espaço vêm da sessão; o corpo não os aceita", async () => {
    const response = await post({
      action: "close",
      competence: "2026-10",
      tenantId: "outro",
      space: "solar",
    });
    expect(response.status).toBe(400);
    expect(closeBoltenCompetence).not.toHaveBeenCalled();

    vi.mocked(closeBoltenCompetence).mockResolvedValue({} as never);
    await post({ action: "close", competence: "2026-10" });
    expect(closeBoltenCompetence).toHaveBeenCalledWith(
      { tenantId: "leadforge", space: "marketing" },
      "2026-10",
    );
  });

  it("competência e ação inválidas são recusadas", async () => {
    expect(
      (await post({ action: "close", competence: "2026-13" })).status,
    ).toBe(400);
    expect(
      (await post({ action: "delete", competence: "2026-10" })).status,
    ).toBe(400);
    expect(
      (await GET(new NextRequest(`${URL}?competence=outubro`))).status,
    ).toBe(400);
  });

  it("conciliar audita uma vez; repetir (já conciliada) não audita de novo", async () => {
    vi.mocked(reconcileBoltenCompetence).mockResolvedValueOnce({
      competence: "2026-10",
      alreadyReconciled: false,
      realTotalBRL: 100,
      forecastTotalBRL: 90,
      payableInvoiceId: "inv1",
      lines: 2,
    });
    vi.mocked(reconcileBoltenCompetence).mockResolvedValueOnce({
      competence: "2026-10",
      alreadyReconciled: true,
      realTotalBRL: 100,
      forecastTotalBRL: 90,
      payableInvoiceId: "inv1",
      lines: 2,
    });

    expect(
      (await post({ action: "reconcile", competence: "2026-10" })).status,
    ).toBe(200);
    expect(
      (await post({ action: "reconcile", competence: "2026-10" })).status,
    ).toBe(200);

    expect(recordActivity).toHaveBeenCalledTimes(1);
    const audit = vi.mocked(recordActivity).mock.calls[0][0];
    expect(audit).toMatchObject({
      tenantId: "leadforge",
      userId: "u1",
      type: "BOLTEN_COST_RECONCILED",
      module: "financeiro",
    });
    expect(JSON.stringify(audit)).not.toMatch(/100|90/);
  });
});
