import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/ownership", () => ({
  requireTenantAdmin: vi.fn(),
}));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
}));
vi.mock("@backend/lib/external-addons/bolten-margin-repository", () => ({
  getBoltenMarginReport: vi.fn(),
}));

import { ForbiddenError } from "@backend/lib/api-errors";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { getBoltenMarginReport } from "@backend/lib/external-addons/bolten-margin-repository";
import { GET } from "./route";

const URL =
  "http://localhost/api/painel/precifica/external-addons/custo-bolten/margem";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireTenantAdmin).mockResolvedValue({
    tenantId: "leadforge",
    user: { id: "u1", name: "Admin" },
  } as never);
  vi.mocked(getBoltenMarginReport).mockResolvedValue({ rows: [] } as never);
});

describe("/custo-bolten/margem", () => {
  it("quem não é admin recebe 403 e nada é lido", async () => {
    vi.mocked(requireTenantAdmin).mockRejectedValue(new ForbiddenError());
    expect((await GET(new NextRequest(URL))).status).toBe(403);
    expect(getBoltenMarginReport).not.toHaveBeenCalled();
  });

  it("tenant e espaço vêm da sessão; filtros são repassados", async () => {
    const response = await GET(
      new NextRequest(`${URL}?competence=2026-10&clientId=c1&plan=service:s1`),
    );
    expect(response.status).toBe(200);
    expect(getBoltenMarginReport).toHaveBeenCalledWith(
      { tenantId: "leadforge", space: "marketing" },
      "2026-10",
      { clientId: "c1", planKey: "service:s1" },
    );
  });

  it("competência inválida é 400", async () => {
    const response = await GET(new NextRequest(`${URL}?competence=2026-13`));
    expect(response.status).toBe(400);
    expect(getBoltenMarginReport).not.toHaveBeenCalled();
  });
});
