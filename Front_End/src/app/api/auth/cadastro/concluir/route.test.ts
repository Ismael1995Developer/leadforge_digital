import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@backend/lib/auth-guard", () => ({
  requireSessionAuth: vi.fn(),
}));
vi.mock("@backend/lib/saas-signup/access", () => ({
  publicSignupEnabled: () => true,
}));
vi.mock("@backend/lib/saas-signup/provision", () => ({
  completeFreeSignup: vi.fn(),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));

import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { SaasCatalogError } from "@backend/lib/saas-catalog/publication";
import { completeFreeSignup } from "@backend/lib/saas-signup/provision";
import {
  TRIAL_TEMPORARILY_UNAVAILABLE_MESSAGE,
  TrialUnavailableError,
} from "@backend/lib/saas-signup/trial-claim-store";
import { POST } from "./route";

const sessionMock = requireSessionAuth as unknown as ReturnType<typeof vi.fn>;
const concludeMock = completeFreeSignup as unknown as ReturnType<typeof vi.fn>;

function req(action: string) {
  return new NextRequest("http://localhost/api/auth/cadastro/concluir", {
    method: "POST",
    body: JSON.stringify({ action }),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  sessionMock.mockReset();
  concludeMock.mockReset();
  sessionMock.mockResolvedValue({ id: "user-1" });
});

describe("POST /api/auth/cadastro/concluir — Feature-076.3", () => {
  it("trava da concessão (teste já usado): 409 explicado, sem dado da pessoa", async () => {
    concludeMock.mockRejectedValue(
      new SaasCatalogError(
        "TRIAL_ALREADY_USED",
        "o teste deste produto já foi usado por esta pessoa",
      ),
    );
    const res = await POST(req("provision_trial"));
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/já foi usado/);
    expect(body.error).toMatch(/Nada foi criado nem cobrado/);
    expect(JSON.stringify(body)).not.toMatch(/user-1|digest|@/);
  });

  it.each([
    [
      "trava da concessão",
      () =>
        new SaasCatalogError(
          "TRIAL_UNAVAILABLE",
          "registro contra teste repetido indisponível",
        ),
    ],
    ["conferência do cadastro", () => new TrialUnavailableError()],
  ])(
    "teste indisponível (%s): 409 com a mensagem neutra, sem motivo técnico",
    async (_, make) => {
      concludeMock.mockRejectedValue(make());
      const res = await POST(req("provision_trial"));
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe(TRIAL_TEMPORARILY_UNAVAILABLE_MESSAGE);
      expect(JSON.stringify(body)).not.toMatch(/segredo|backfill|HMAC/i);
    },
  );

  it("erro desconhecido continua genérico (500)", async () => {
    concludeMock.mockRejectedValue(new Error("falha interna com detalhe"));
    const res = await POST(req("provision_trial"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "Não foi possível concluir o cadastro.",
    });
  });
});
