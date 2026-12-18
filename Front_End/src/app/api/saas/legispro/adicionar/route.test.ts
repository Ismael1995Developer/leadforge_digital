import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@backend/lib/auth-guard", () => ({
  requireSessionAuth: vi.fn(),
}));
vi.mock("@backend/lib/saas-signup/add-product", () => ({
  addLegisproToOrganization: vi.fn(),
}));
vi.mock("../../assinaturas/respond", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../assinaturas/respond")>()),
  guardMutation: () => undefined,
}));

import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { addLegisproToOrganization } from "@backend/lib/saas-signup/add-product";
import { SignupFlowError } from "@backend/lib/saas-signup/errors";
import { TrialUnavailableError } from "@backend/lib/saas-signup/trial-claim-store";
import { POST } from "./route";

const sessionMock = requireSessionAuth as unknown as ReturnType<typeof vi.fn>;
const addMock = addLegisproToOrganization as unknown as ReturnType<
  typeof vi.fn
>;

function req() {
  return new NextRequest("http://localhost/api/saas/legispro/adicionar", {
    method: "POST",
    body: "{}",
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  sessionMock.mockReset();
  addMock.mockReset();
  sessionMock.mockResolvedValue({ id: "user-1" });
});

describe("POST /api/saas/legispro/adicionar — Feature-076.3", () => {
  it("teste indisponível: 409 com code, para a tela mostrar aviso neutro", async () => {
    addMock.mockRejectedValue(new TrialUnavailableError("indisponível agora"));
    const res = await POST(req());
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "indisponível agora",
      code: "TRIAL_UNAVAILABLE",
    });
  });

  it("outra recusa do cadastro segue sem code", async () => {
    addMock.mockRejectedValue(new SignupFlowError(409, "Sem versão."));
    const res = await POST(req());
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Sem versão." });
  });

  it("sucesso diz se veio sem teste por uso anterior", async () => {
    addMock.mockResolvedValue({
      created: true,
      organizationId: "org-1",
      trialAlreadyUsed: true,
    });
    const res = await POST(req());
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      created: true,
      trialAlreadyUsed: true,
    });
  });
});
