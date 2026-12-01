/**
 * Borda do cadastro: o CompleteRegistration do LegisPro aceita o cookie da
 * landing (`lp_mkt_consent`) além do banner da LeadForge. O envio é simulado;
 * a Graph API não é chamada.
 */

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type CompleteRegistrationInput = Parameters<
  typeof import("@backend/lib/tracking/legispro-registration").sendLegisproCompleteRegistration
>[0];

const sendLegisproCompleteRegistration = vi
  .fn<(input: CompleteRegistrationInput) => Promise<"skipped">>()
  .mockResolvedValue("skipped");
const fetchMock = vi.fn(async (url: unknown) => {
  if (String(url).includes("graph.facebook.com")) {
    throw new Error("teste não pode chamar a Graph API");
  }
  return { ok: true };
});

vi.mock("@backend/lib/tracking/legispro-registration", async () => {
  const actual = await vi.importActual<
    typeof import("@backend/lib/tracking/legispro-registration")
  >("@backend/lib/tracking/legispro-registration");
  return {
    ...actual,
    sendLegisproCompleteRegistration: (
      ...args: Parameters<typeof actual.sendLegisproCompleteRegistration>
    ) => sendLegisproCompleteRegistration(...args),
  };
});

vi.mock("@backend/lib/rate-limit-store", () => ({
  consumeSharedRateLimit: async () => ({ ok: true }),
}));

vi.mock("@backend/lib/turnstile", () => ({
  checkTurnstile: async () => ({ ok: true }),
}));

vi.mock("@backend/lib/saas-catalog/release", () => ({
  currentSignupRelease: async () => ({ id: "rel-1" }),
}));

vi.mock("@backend/lib/saas-signup/repository", () => ({
  registerPublicSignup: async () => ({
    outcome: "created",
    userId: "user-1",
  }),
}));

vi.mock("@backend/lib/saas-signup/verification-email", () => ({
  sendVerificationEmail: async () => false,
}));

vi.mock("@backend/lib/saas-signup/existing-account-email", () => ({
  sendExistingAccountEmail: async () => undefined,
}));

import { COOKIE_CONSENT_VERSION } from "@backend/lib/tracking/cookieConsent";
import {
  ADULT_DECLARATION_VERSION,
  SIGNUP_PRIVACY_VERSION,
  SIGNUP_TERMS_VERSION,
} from "@backend/lib/saas-signup/terms";
import { POST } from "./route";

const ORIGIN = "http://localhost:3000";

const body = {
  organizationName: "Escritório Teste",
  email: "titular@example.com",
  password: "senha-forte-1",
  turnstileToken: "verificacao-de-teste",
  produto: "erp_juridico",
  plano: "plus",
  ciclo: "monthly",
  contact: {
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
  },
  acceptTerms: true,
  termsVersion: SIGNUP_TERMS_VERSION,
  privacyVersion: SIGNUP_PRIVACY_VERSION,
  birthDate: "1990-05-07",
  adultDeclaration: true,
  adultDeclarationVersion: ADULT_DECLARATION_VERSION,
};

function post(cookie?: string) {
  return POST(
    new NextRequest(`${ORIGIN}/api/auth/cadastro`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "203.0.113.10",
        "user-agent": "Navegador/1.0",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

const attribution = encodeURIComponent(
  JSON.stringify({
    utm_source: "meta",
    fbp: "fb.1.1710000000000.AbCdEf123",
    fbc: "fb.1.1710000000000.ClickId1",
  }),
);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  process.env.SAAS_PUBLIC_SIGNUP = "1";
  process.env.TURNSTILE_SECRET_KEY = "segredo-de-teste";
  delete process.env.LEGISPRO_META_CAPI_TOKEN;
});

afterEach(() => {
  delete process.env.SAAS_PUBLIC_SIGNUP;
  delete process.env.TURNSTILE_SECRET_KEY;
  vi.unstubAllGlobals();
});

describe("POST /api/auth/cadastro — CompleteRegistration", () => {
  it("aceite só da landing (lp_mkt_consent) libera o evento e repassa a atribuição", async () => {
    const res = await post(
      `lp_mkt_consent=granted; lp_meta_attr=${attribution}`,
    );
    expect(res.status).toBe(200);
    expect(sendLegisproCompleteRegistration).toHaveBeenCalledWith(
      expect.objectContaining({
        marketingConsent: true,
        userId: "user-1",
        plan: { plano: "plus", ciclo: "monthly" },
        fbp: "fb.1.1710000000000.AbCdEf123",
        fbc: "fb.1.1710000000000.ClickId1",
        userAgent: "Navegador/1.0",
      }),
    );
    const sent = sendLegisproCompleteRegistration.mock.calls[0][0];
    expect(sent).not.toHaveProperty("email");
    expect(sent).not.toHaveProperty("phone");
    expect(JSON.stringify(sent)).not.toMatch(/529\.982\.247-25|99999-0000/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("aceite do banner da LeadForge continua valendo sem o cookie da landing", async () => {
    const leadforge = encodeURIComponent(
      JSON.stringify({
        necessary: true,
        analytics: false,
        marketing: true,
        functional: false,
        version: COOKIE_CONSENT_VERSION,
        timestamp: "2026-12-01T00:00:00.000Z",
      }),
    );
    const res = await post(`lfd_cookie_consent=${leadforge}`);
    expect(res.status).toBe(200);
    expect(sendLegisproCompleteRegistration).toHaveBeenCalledWith(
      expect.objectContaining({ marketingConsent: true, userId: "user-1" }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sem aceite da LeadForge nem da landing o evento sai como recusa", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(sendLegisproCompleteRegistration).toHaveBeenCalledWith(
      expect.objectContaining({ marketingConsent: false, userId: "user-1" }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
