/**
 * Feature-074.3 — cadastro de teste do LegisPro na borda: só e-mail, senha,
 * aceites e declaração; a política do teste é conferida no servidor antes de
 * criar a conta; plano pré-selecionado não viaja para o teste; a data de
 * nascimento é opcional só no LegisPro. Banco, e-mail e Turnstile são dublês.
 */

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const registerPublicSignup = vi.fn<(input: unknown) => Promise<object>>(
  async () => ({
    outcome: "created" as const,
    userId: "user-1",
  }),
);
const getPublicOffer = vi.fn();

vi.mock("@backend/lib/tracking/legispro-registration", async () => ({
  ...(await vi.importActual<
    typeof import("@backend/lib/tracking/legispro-registration")
  >("@backend/lib/tracking/legispro-registration")),
  sendLegisproCompleteRegistration: async () => "skipped",
}));
vi.mock("@backend/lib/rate-limit-store", () => ({
  consumeSharedRateLimit: async () => ({ ok: true }),
}));
vi.mock("@backend/lib/turnstile", () => ({
  checkTurnstile: async () => ({ ok: true }),
}));
vi.mock("@backend/lib/saas-catalog/release", () => ({
  currentSignupRelease: async () => ({ id: "rel-1" }),
}));
vi.mock("@backend/lib/saas-catalog/public-offer", () => ({
  getPublicOffer: (...args: unknown[]) => getPublicOffer(...args),
}));
vi.mock("@backend/lib/saas-signup/repository", () => ({
  registerPublicSignup: (input: unknown) => registerPublicSignup(input),
}));
vi.mock("@backend/lib/saas-signup/verification-email", () => ({
  sendVerificationEmail: async () => false,
}));
vi.mock("@backend/lib/saas-signup/existing-account-email", () => ({
  sendExistingAccountEmail: async () => undefined,
}));

import {
  ADULT_DECLARATION_VERSION,
  SIGNUP_PRIVACY_VERSION,
  SIGNUP_TERMS_VERSION,
} from "@backend/lib/saas-signup/terms";
import { POST } from "./route";

const teste = {
  email: "Pessoa.Teste@example.com",
  password: "senha-forte-1",
  turnstileToken: "verificacao-de-teste",
  produto: "erp_juridico",
  intencao: "teste",
  acceptTerms: true,
  termsVersion: SIGNUP_TERMS_VERSION,
  privacyVersion: SIGNUP_PRIVACY_VERSION,
  adultDeclaration: true,
  adultDeclarationVersion: ADULT_DECLARATION_VERSION,
};

const contact = {
  fullName: "Maria da Silva",
  personType: "PF",
  cpfCnpj: "529.982.247-25",
  phone: "(51) 99999-0000",
  zipCode: "90010-000",
  streetName: "Rua das Flores",
  streetNumber: "100",
  neighborhood: "Centro",
  city: "Porto Alegre",
  state: "RS",
};

function post(body: unknown, cookie?: string) {
  return POST(
    new NextRequest("http://localhost:3000/api/auth/cadastro", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "203.0.113.10",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

const offer = (trialStatus: "on" | "off" | "unknown", trialDays: number) => ({
  productKey: "erp_juridico",
  trialStatus,
  trialDays,
});

beforeEach(() => {
  process.env.SAAS_PUBLIC_SIGNUP = "1";
  process.env.TURNSTILE_SECRET_KEY = "segredo-de-teste";
  registerPublicSignup.mockClear();
  getPublicOffer.mockReset();
});

describe("cadastro de teste do LegisPro (Feature-074.3)", () => {
  it("só e-mail, senha, aceites e declaração: cria a conta com intenção de teste", async () => {
    getPublicOffer.mockResolvedValue(offer("on", 7));
    const res = await post({ ...teste, plano: "plus", ciclo: "monthly" });
    expect(res.status).toBe(200);
    const input = registerPublicSignup.mock.calls[0]![0] as Record<
      string,
      unknown
    >;
    expect(input).toMatchObject({
      intent: "trial",
      organizationName: "Meu escritório",
      productKey: "erp_juridico",
      planChoice: null,
      adult: { birthDate: null },
    });
    expect(input.contact).toBeUndefined();
  });

  it("convênio do link (Feature-078): só o código vai para o rascunho; fora do formato é ignorado", async () => {
    getPublicOffer.mockResolvedValue(offer("on", 7));
    await post(teste, "lf_convenio=parceiro-1");
    await post(teste, "lf_convenio=a%20b");
    expect(
      registerPublicSignup.mock.calls.map(
        (c) => (c[0] as { agreementCode?: unknown }).agreementCode,
      ),
    ).toEqual(["PARCEIRO-1", null]);
  });

  it("teste desligado: 409 com explicação e nenhuma conta criada", async () => {
    getPublicOffer.mockResolvedValue(offer("off", 0));
    const res = await post(teste);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      trialUnavailable: true,
      trialStatus: "off",
    });
    expect(registerPublicSignup).not.toHaveBeenCalled();
  });

  it("política ilegível (unknown) ou oferta ausente: 409 e nada criado", async () => {
    getPublicOffer.mockResolvedValue(offer("unknown", 0));
    expect((await post(teste)).status).toBe(409);
    getPublicOffer.mockResolvedValue(null);
    const res = await post(teste);
    expect(res.status).toBe(409);
    expect((await res.json()).trialStatus).toBe("unknown");
    expect(registerPublicSignup).not.toHaveBeenCalled();
  });

  it("teste no Flow é recusado (400): o teste enxuto é só do LegisPro", async () => {
    const res = await post({ ...teste, produto: "leadforge_flow" });
    expect(res.status).toBe(400);
    expect(registerPublicSignup).not.toHaveBeenCalled();
  });

  it("sem a declaração de maioridade o teste é recusado (a data é opcional, a declaração não)", async () => {
    getPublicOffer.mockResolvedValue(offer("on", 7));
    const semDeclaracao: Record<string, unknown> = { ...teste };
    delete semDeclaracao.adultDeclaration;
    expect((await post(semDeclaracao)).status).toBe(400);
    expect((await post({ ...teste, adultDeclaration: false })).status).toBe(
      400,
    );
    expect(registerPublicSignup).not.toHaveBeenCalled();
  });

  it("data informada continua conferida: menor de 18 é recusado sem gravar", async () => {
    getPublicOffer.mockResolvedValue(offer("on", 7));
    const res = await post({ ...teste, birthDate: "2015-01-01" });
    expect(res.status).toBe(400);
    expect(registerPublicSignup).not.toHaveBeenCalled();
  });

  it("compra do LegisPro sem data de nascimento passa (contato e nome seguem obrigatórios)", async () => {
    const compra: Record<string, unknown> = {
      ...teste,
      intencao: "compra",
      organizationName: "Escritório Teste",
      contact,
    };
    expect((await post(compra)).status).toBe(200);
    expect(registerPublicSignup.mock.calls[0]![0]).toMatchObject({
      intent: "purchase",
      adult: { birthDate: null },
    });
    const semContato = { ...compra };
    delete semContato.contact;
    expect((await post(semContato)).status).toBe(400);
    expect(getPublicOffer).not.toHaveBeenCalled();
  });

  it("Flow continua exigindo a data de nascimento", async () => {
    const flow: Record<string, unknown> = {
      ...teste,
      produto: "leadforge_flow",
      organizationName: "Agência Teste",
      contact,
    };
    delete flow.intencao;
    expect((await post(flow)).status).toBe(400);
    expect((await post({ ...flow, birthDate: "1990-05-07" })).status).toBe(200);
  });
});
