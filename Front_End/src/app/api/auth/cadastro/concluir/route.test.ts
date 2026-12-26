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
const limitMock = vi.hoisted(() => vi.fn());
vi.mock("@backend/lib/saas-agreements/join", () => ({
  limitAgreementAttempts: limitMock,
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
import { AgreementError } from "@backend/lib/saas-agreements/errors";
import { POST } from "./route";

const sessionMock = requireSessionAuth as unknown as ReturnType<typeof vi.fn>;
const concludeMock = completeFreeSignup as unknown as ReturnType<typeof vi.fn>;

function req(action: string, convenio?: object) {
  return new NextRequest("http://localhost/api/auth/cadastro/concluir", {
    method: "POST",
    body: JSON.stringify({ action, convenio }),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  sessionMock.mockReset();
  concludeMock.mockReset();
  limitMock.mockReset();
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

describe("convênio no teste — Feature-078", () => {
  const convenio = { codigo: "parceiro", nome: "Pessoa Fictícia", oab: "123" };

  it("passa código e dados à concessão, com limite de tentativas", async () => {
    concludeMock.mockResolvedValue({ kind: "provisioned", created: true });
    await POST(req("provision_trial", convenio));
    expect(limitMock).toHaveBeenCalledTimes(1);
    expect(concludeMock.mock.calls[0]![0]).toMatchObject({
      agreement: { code: "PARCEIRO", identity: { oab: "123" } },
    });
  });

  it("recusa volta com o motivo e o código que a tela trata, sem o dado", async () => {
    concludeMock.mockRejectedValue(new AgreementError("ALREADY_USED"));
    const res = await POST(req("provision_trial", convenio));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("AGREEMENT_REFUSED");
    expect(JSON.stringify(body)).not.toMatch(/123|Fictícia/);
  });

  it("limite estourado é 429 e nada é concedido; convênio fora do teste é 400", async () => {
    limitMock.mockRejectedValue(new AgreementError("RATE_LIMITED"));
    expect((await POST(req("provision_trial", convenio))).status).toBe(429);
    expect((await POST(req("provision_checkout", convenio))).status).toBe(400);
    expect(concludeMock).not.toHaveBeenCalled();
  });
});
