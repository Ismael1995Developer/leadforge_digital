/**
 * Feature-076.5 — cadastro social de ponta a ponta: botão (iniciar com
 * contexto) → handler real do Auth.js → provedor → callback → ticket de
 * CADASTRO → `POST /api/auth/cadastro/social` → `social-ticket` → sessão.
 *
 * VALIDAÇÃO SIMULADA: Google e Microsoft são provedores falsos
 * (`auth.social.test-support.ts`); nenhuma chamada sai da máquina, nenhuma
 * conta real é usada e nenhum e-mail real sai (o envio é trocado por um espião
 * que só guarda o texto). Turnstile, versão liberada e oferta do teste são
 * simulados; o resto (Auth.js, banco, transação, registro anti-repetição) é
 * real, no banco de teste.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Front_End/src/auth.social-signup.integration.test.ts --maxWorkers=1
 */

import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const ENV = vi.hoisted(() => {
  const env = {
    AUTH_SECRET: "a".repeat(40),
    AUTH_URL: "http://localhost:3000",
    AUTH_TRUST_HOST: "true",
    SOCIAL_LOGIN_GOOGLE_ENABLED: "true",
    AUTH_GOOGLE_ID: "google-client-exemplo",
    AUTH_GOOGLE_SECRET: "google-secret-exemplo",
    SOCIAL_LOGIN_MICROSOFT_ENABLED: "true",
    AUTH_MICROSOFT_ENTRA_ID_ID: "ms-client-exemplo",
    AUTH_MICROSOFT_ENTRA_ID_SECRET: "ms-secret-exemplo",
    SAAS_PUBLIC_SIGNUP: "1",
    TURNSTILE_SECRET_KEY: "segredo-de-teste",
  };
  Object.assign(process.env, env);
  return env;
});

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn<
    (opts: { to: string; subject: string; text?: string }) => Promise<{
      success: boolean;
    }>
  >(async () => ({ success: true })),
  turnstile: vi.fn(async (token: string | undefined) =>
    token === "ruim"
      ? ({ ok: false, reason: "invalid" } as const)
      : ({ ok: true } as const),
  ),
  release: vi.fn(async () => ({ id: "versao-simulada" }) as unknown),
  offer: vi.fn(
    async () =>
      ({ trialStatus: "on", trialDays: 7 }) as {
        trialStatus: string;
        trialDays: number;
      } | null,
  ),
  conversion: vi.fn<(input: { marketingConsent: boolean }) => Promise<void>>(
    async () => undefined,
  ),
}));

vi.mock("@backend/lib/email/sender", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("@backend/lib/turnstile", async (orig) => ({
  ...(await orig<typeof import("@backend/lib/turnstile")>()),
  checkTurnstile: mocks.turnstile,
}));
vi.mock("@backend/lib/saas-catalog/release", async (orig) => ({
  ...(await orig<typeof import("@backend/lib/saas-catalog/release")>()),
  currentSignupRelease: mocks.release,
}));
vi.mock("@backend/lib/saas-catalog/public-offer", async (orig) => ({
  ...(await orig<typeof import("@backend/lib/saas-catalog/public-offer")>()),
  getPublicOffer: mocks.offer,
}));
vi.mock("@backend/lib/tracking/legispro-registration", async (orig) => ({
  ...(await orig<
    typeof import("@backend/lib/tracking/legispro-registration")
  >()),
  sendLegisproCompleteRegistration: mocks.conversion,
}));

import { prisma } from "@backend/lib/prisma";
import { clearRemoteJwksCache } from "@backend/lib/auth/social/id-token";
import {
  SOCIAL_SIGNUP_CODE_MAX_ATTEMPTS,
  createSocialSignupAccount,
  readSocialSignupTicket,
  socialSignupState,
} from "@backend/lib/auth/social/signup";
import { newSocialSecret } from "@backend/lib/auth/social/ticket";
import { enableTrialClaimsForTests } from "@backend/lib/saas-signup/trial-claim-test-support";
import {
  trialClaimGateForUser,
  trialDecision,
  recordTrialClaims,
} from "@backend/lib/saas-signup/trial-claim-store";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import {
  ADULT_DECLARATION_VERSION,
  SIGNUP_PRIVACY_VERSION,
  SIGNUP_TERMS_VERSION,
} from "@backend/lib/saas-signup/terms";
import { requireTestDatabaseUrl } from "../../test/guard-database";
import { POST as cadastroSocial } from "./app/api/auth/cadastro/social/route";
import { POST } from "./app/api/auth/[...nextauth]/route";
import {
  Browser,
  MS,
  ORIGIN,
  WORK_TID,
  consume,
  csrf,
  fakeFetch,
  googleClaims,
  issuedTokens,
  msClaims,
  pathOf,
  session,
  socialFlow,
  start,
  usedIps,
} from "./auth.social.test-support";

requireTestDatabaseUrl();

const RUN = `t765${Date.now()}`;
const TRIAL = { produto: "erp_juridico", intencao: "teste" };
const FORM = {
  acceptTerms: true,
  termsVersion: SIGNUP_TERMS_VERSION,
  privacyVersion: SIGNUP_PRIVACY_VERSION,
  adultDeclaration: true,
  adultDeclarationVersion: ADULT_DECLARATION_VERSION,
};

const createdEmails = new Set<string>();
const sub = (tag: string) => `${RUN}${tag}`;
const gmail = (tag: string) => `${sub(tag)}@gmail.com`;
const work = (tag: string) => `${sub(tag)}@empresa.example`;

async function signupForm(
  b: Browser,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  const res = await cadastroSocial(
    new NextRequest(`${ORIGIN}/api/auth/cadastro/social`, {
      method: "POST",
      headers: b.headers({
        "content-type": "application/json",
        origin: ORIGIN,
        "sec-fetch-site": "same-origin",
        ...headers,
      }),
      body: JSON.stringify(body),
    }),
  );
  b.store(res);
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

/** Código que o espião do e-mail guardou para este endereço. */
function lastCodeFor(email: string): string | null {
  const calls = mocks.sendEmail.mock.calls
    .map((c) => c[0])
    .filter((o) => o.to === email && o.subject.includes("código de cadastro"));
  const text = calls.at(-1)?.text ?? "";
  return /(\d{6})/.exec(text)?.[1] ?? null;
}

async function userByEmail(email: string) {
  return prisma.user.findUnique({
    where: { email },
    include: {
      identities: true,
      signupDraft: true,
      signupTermsAcceptances: true,
    },
  });
}

async function signupTicket(b: Browser) {
  const state = await socialSignupState({ cookieHeader: b.header() });
  return state;
}

beforeAll(async () => {
  // O IdP falso assina e-mails com o RUN; nada de outra execução interfere.
});

beforeEach(() => {
  clearRemoteJwksCache();
  vi.stubGlobal("fetch", fakeFetch);
  mocks.sendEmail.mockClear();
  mocks.conversion.mockClear();
  mocks.turnstile.mockClear();
  mocks.offer.mockImplementation(async () => ({
    trialStatus: "on",
    trialDays: 7,
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(process.env, ENV);
});

afterAll(async () => {
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { email: { in: [...createdEmails] } },
        { email: { startsWith: RUN } },
      ],
    },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  // Nenhum token do provedor ficou no banco.
  const dump = JSON.stringify([
    await prisma.socialAuthTicket.findMany({
      where: { subject: { startsWith: RUN } },
    }),
    await prisma.userIdentity.findMany({ where: { userId: { in: ids } } }),
  ]);
  for (const t of issuedTokens) expect(dump).not.toContain(t);

  await prisma.socialAuthTicket.deleteMany({
    where: { OR: [{ subject: { startsWith: RUN } }, { userId: { in: ids } }] },
  });
  await prisma.userAccessEvent.deleteMany({ where: { userId: { in: ids } } });
  await prisma.userActivityEvent.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  const ipKeys = [...usedIps];
  await prisma.rateLimitBucket.deleteMany({
    where: {
      OR: [
        ...ipKeys.map((ip) => ({ key: { endsWith: `:${ip}` } })),
        { key: { contains: RUN } },
        { key: { startsWith: "social-ticket:" } },
      ],
    },
  });
});

// ---------------------------------------------------------------- casos --

describe("076.5 começo e callback", () => {
  it("começo pelo cadastro + identidade nova → ticket de CADASTRO, nenhuma conta ainda", async () => {
    const { browser, location } = await socialFlow(
      "google",
      googleClaims(sub("g1")),
      { cadastro: TRIAL },
    );
    expect(pathOf(location)).toBe("/cadastro/social");
    expect(await userByEmail(gmail("g1"))).toBeNull();
    const row = await prisma.socialAuthTicket.findFirst({
      where: { subject: sub("g1") },
    });
    expect(row?.purpose).toBe("signup");
    expect(row?.userId).toBeNull();
    expect(row?.signupContext).toEqual({
      v: 1,
      productKey: "erp_juridico",
      intent: "trial",
      ref: null,
    });
    // Prazo do cadastro: 30 min, e o vínculo renovado junto.
    expect(row!.expiresAt.getTime() - row!.createdAt.getTime()).toBe(
      30 * 60 * 1000,
    );
    // O cookie do contexto já saiu (o contexto está no banco).
    expect(browser.jar.has("lf_social_signup")).toBe(false);
    expect(await signupTicket(browser)).toMatchObject({
      status: "ready",
      provider: "google",
      providerEmail: gmail("g1"),
      emailProven: true,
    });
  });

  it("começo pelo LOGIN com identidade nova continua em 'sem conta' (nada é criado)", async () => {
    const { location } = await socialFlow("google", googleClaims(sub("g2")));
    expect(pathOf(location)).toBe("/login?social=sem-conta");
    expect(
      await prisma.socialAuthTicket.count({ where: { subject: sub("g2") } }),
    ).toBe(0);
  });

  it("contexto adulterado, ou de outro começo (outro vínculo), não vira cadastro", async () => {
    const a = new Browser();
    expect((await start(a, "google", undefined, TRIAL)).status).toBe(200);
    const ctx = a.jar.get("lf_social_signup")!;
    a.jar.set("lf_social_signup", `${ctx.slice(0, -2)}xx`);
    const tampered = await socialFlow("google", googleClaims(sub("g3")), {
      browser: a,
      skipStart: true,
    });
    expect(pathOf(tampered.location)).toBe("/login?social=sem-conta");

    const b = new Browser();
    expect((await start(b, "google", undefined, TRIAL)).status).toBe(200);
    const stolen = b.jar.get("lf_social_signup")!;
    const c = new Browser();
    expect((await start(c, "google")).status).toBe(200);
    c.jar.set("lf_social_signup", stolen);
    const mixed = await socialFlow("google", googleClaims(sub("g4")), {
      browser: c,
      skipStart: true,
    });
    expect(pathOf(mixed.location)).toBe("/login?social=sem-conta");
  });

  it("iniciar recusa contexto fora da lista e cadastro público desligado", async () => {
    const b = new Browser();
    expect(
      (
        await start(b, "google", undefined, {
          ...TRIAL,
          produto: "leadforge_flow",
        })
      ).status,
    ).toBe(404);
    expect(
      (await start(b, "google", undefined, { ...TRIAL, intencao: "compra" }))
        .status,
    ).toBe(400);
    process.env.SAAS_PUBLIC_SIGNUP = "0";
    expect((await start(b, "google", undefined, TRIAL)).status).toBe(404);
  });

  it("e-mail COMPROVADO de conta existente: avisa e não vincula", async () => {
    const existing = await prisma.user.create({
      data: {
        email: gmail("g5"),
        password: await bcrypt.hash("x".repeat(20), 4),
        name: "Existente",
        role: "colaborador",
        emailVerifiedAt: new Date(),
      },
    });
    createdEmails.add(existing.email);
    const { location } = await socialFlow("google", googleClaims(sub("g5")), {
      cadastro: TRIAL,
    });
    expect(pathOf(location)).toBe("/login?social=conta-existente");
    expect(
      await prisma.userIdentity.count({ where: { userId: existing.id } }),
    ).toBe(0);
  });
});

describe("076.5 Gmail comprovado: conta na hora, sem senha", () => {
  it("cria conta, identidade, rascunho e aceite numa vez; sessão pelo social-ticket; sem teste concedido aqui", async () => {
    const { browser } = await socialFlow("google", googleClaims(sub("g10")), {
      cadastro: TRIAL,
    });
    const res = await signupForm(browser, { ...FORM, turnstileToken: "ok" });
    expect(res).toEqual({
      status: 200,
      body: { ok: true, step: "entrar", next: "/checkout?intencao=teste" },
    });
    createdEmails.add(gmail("g10"));
    const user = await userByEmail(gmail("g10"));
    expect(user).not.toBeNull();
    expect(user!.password).toBeNull();
    expect(user!.hasPassword).toBe(false);
    expect(user!.emailVerifiedAt).not.toBeNull();
    expect(user!.name).toBe("Pessoa Exemplo");
    expect(user!.role).toBe("colaborador");
    expect(user!.spaces).toEqual([]);
    expect(user!.isMasterAdmin).toBe(false);
    expect(user!.adultDeclaredAt).not.toBeNull();
    expect(user!.adultDeclarationVersion).toBe(ADULT_DECLARATION_VERSION);
    expect(user!.identities).toHaveLength(1);
    expect(user!.identities[0]).toMatchObject({
      provider: "google",
      subject: sub("g10"),
      emailOwnershipProven: true,
    });
    expect(user!.signupDraft).toMatchObject({
      productKey: "erp_juridico",
      intent: "trial",
      // Feature-076.7: origem no funil, só o nome do provedor.
      signupVia: "google",
      organizationName: "Meu escritório",
      packageCode: null,
      consumedAt: null,
    });
    expect(user!.signupTermsAcceptances[0]).toMatchObject({
      termsVersion: SIGNUP_TERMS_VERSION,
      privacyVersion: SIGNUP_PRIVACY_VERSION,
      adultDeclarationVersion: ADULT_DECLARATION_VERSION,
    });
    // Sem organização, tenant, concessão ou cobrança nesta etapa.
    expect(
      await prisma.tenantMembership.count({ where: { userId: user!.id } }),
    ).toBe(0);
    expect(
      await prisma.saasProvision.count({
        where: { idempotencyKey: { contains: user!.id } },
      }),
    ).toBe(0);
    // Conversão com a mesma regra de consentimento: sem aceite, sem envio de marketing.
    expect(mocks.conversion).toHaveBeenCalledTimes(1);
    expect(mocks.conversion.mock.calls[0]![0].marketingConsent).toBe(false);

    // A sessão nasce pelo ticket de login da 076.4, como conta de cadastro SaaS.
    expect(browser.hasSession()).toBe(false);
    await consume(browser, { stayConnected: "true" });
    expect(browser.hasSession()).toBe(true);
    const s = await session(browser);
    expect(s?.user).toMatchObject({ email: gmail("g10") });
    expect(s?.user?.tenantId).toBeUndefined();
  });

  it("conta só social não entra por senha (nenhuma senha serve)", async () => {
    const b = new Browser();
    const token = await csrf(b);
    for (const password of ["", "x", "s".repeat(24)]) {
      const res = await POST(
        new NextRequest(`${ORIGIN}/api/auth/callback/credentials`, {
          method: "POST",
          headers: b.headers({
            "content-type": "application/x-www-form-urlencoded",
          }),
          body: new URLSearchParams({
            csrfToken: token,
            email: gmail("g10"),
            password: password || "y",
          }),
        }),
      );
      b.store(res);
      expect(b.hasSession()).toBe(false);
    }
  });

  it("replay: o mesmo ticket não cria outra conta", async () => {
    const { browser } = await socialFlow("google", googleClaims(sub("g11")), {
      cadastro: TRIAL,
    });
    const copy = browser.clone();
    expect(
      (await signupForm(browser, { ...FORM, turnstileToken: "ok" })).status,
    ).toBe(200);
    createdEmails.add(gmail("g11"));
    const again = await signupForm(copy, { ...FORM, turnstileToken: "ok" });
    expect(again.status).toBe(410);
    expect(await prisma.user.count({ where: { email: gmail("g11") } })).toBe(1);
  });

  it("envios simultâneos do mesmo ticket: uma conta, uma resposta de sucesso", async () => {
    const { browser } = await socialFlow("google", googleClaims(sub("g12")), {
      cadastro: TRIAL,
    });
    const results = await Promise.all(
      // 3: o limite por e-mail (3/h) responderia 429 a um quarto envio.
      Array.from({ length: 3 }, () =>
        signupForm(browser.clone(), { ...FORM, turnstileToken: "ok" }),
      ),
    );
    createdEmails.add(gmail("g12"));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 410)).toHaveLength(2);
    expect(await prisma.user.count({ where: { email: gmail("g12") } })).toBe(1);
    expect(
      await prisma.userIdentity.count({ where: { subject: sub("g12") } }),
    ).toBe(1);
  });

  it("dois navegadores com a MESMA identidade ao mesmo tempo: uma conta, o outro recebe conflito sem vínculo", async () => {
    const one = await socialFlow("google", googleClaims(sub("g13")), {
      cadastro: TRIAL,
    });
    const two = await socialFlow("google", googleClaims(sub("g13")), {
      cadastro: TRIAL,
    });
    const results = await Promise.all([
      signupForm(one.browser, { ...FORM, turnstileToken: "ok" }),
      signupForm(two.browser, { ...FORM, turnstileToken: "ok" }),
    ]);
    createdEmails.add(gmail("g13"));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.user.count({ where: { email: gmail("g13") } })).toBe(1);
    expect(
      await prisma.userIdentity.count({ where: { subject: sub("g13") } }),
    ).toBe(1);
  });

  it("ticket levado para outro navegador (sem o vínculo) não vale", async () => {
    const { browser } = await socialFlow("google", googleClaims(sub("g14")), {
      cadastro: TRIAL,
    });
    const thief = new Browser();
    thief.jar.set("lf_social_ticket", browser.jar.get("lf_social_ticket")!);
    expect(
      (await signupForm(thief, { ...FORM, turnstileToken: "ok" })).status,
    ).toBe(410);
    // Vínculo de outro começo também não serve.
    expect((await start(thief, "google")).status).toBe(200);
    thief.jar.set("lf_social_ticket", browser.jar.get("lf_social_ticket")!);
    expect(
      (await signupForm(thief, { ...FORM, turnstileToken: "ok" })).status,
    ).toBe(410);
    expect(await userByEmail(gmail("g14"))).toBeNull();
  });

  it("CSRF: sem Origin, cross-site ou sem JSON → 403 e nada criado", async () => {
    const { browser } = await socialFlow("google", googleClaims(sub("g15")), {
      cadastro: TRIAL,
    });
    expect(
      (
        await signupForm(
          browser,
          { ...FORM, turnstileToken: "ok" },
          { origin: "" },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await signupForm(
          browser,
          { ...FORM, turnstileToken: "ok" },
          {
            origin: "https://atacante.example",
            "sec-fetch-site": "cross-site",
          },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await signupForm(
          browser,
          { ...FORM, turnstileToken: "ok" },
          { "content-type": "text/plain" },
        )
      ).status,
    ).toBe(403);
    expect(await userByEmail(gmail("g15"))).toBeNull();
  });

  it("produto, intenção ou senha no corpo são recusados (só vale o contexto do ticket)", async () => {
    const { browser } = await socialFlow("google", googleClaims(sub("g16")), {
      cadastro: TRIAL,
    });
    for (const extra of [
      { produto: "leadforge_flow" },
      { intencao: "compra" },
      { password: "s".repeat(24) },
    ]) {
      const res = await signupForm(browser, {
        ...FORM,
        turnstileToken: "ok",
        ...extra,
      });
      expect(res.status).toBe(400);
    }
    expect(await userByEmail(gmail("g16"))).toBeNull();
  });

  it("Turnstile recusado, termos sem aceite ou sem declaração de maioridade → nada criado", async () => {
    const { browser } = await socialFlow("google", googleClaims(sub("g17")), {
      cadastro: TRIAL,
    });
    expect(
      (await signupForm(browser, { ...FORM, turnstileToken: "ruim" })).status,
    ).toBe(403);
    expect(
      (
        await signupForm(browser, {
          ...FORM,
          acceptTerms: false,
          turnstileToken: "ok",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await signupForm(browser, {
          ...FORM,
          adultDeclaration: false,
          turnstileToken: "ok",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await signupForm(browser, {
          ...FORM,
          birthDate: "2015-01-01",
          turnstileToken: "ok",
        })
      ).status,
    ).toBe(400);
    expect(await userByEmail(gmail("g17"))).toBeNull();
  });

  it("teste desligado agora → 409 sem conta; o ticket continua do mesmo navegador", async () => {
    const { browser } = await socialFlow("google", googleClaims(sub("g18")), {
      cadastro: TRIAL,
    });
    mocks.offer.mockImplementation(async () => ({
      trialStatus: "off",
      trialDays: 0,
    }));
    const res = await signupForm(browser, { ...FORM, turnstileToken: "ok" });
    expect(res.status).toBe(409);
    expect(res.body.trialUnavailable).toBe(true);
    expect(await userByEmail(gmail("g18"))).toBeNull();
  });

  it("consentimento de marketing segue a regra do cadastro com senha", async () => {
    const { browser } = await socialFlow("google", googleClaims(sub("g19")), {
      cadastro: TRIAL,
    });
    browser.jar.set("lp_mkt_consent", "granted");
    expect(
      (await signupForm(browser, { ...FORM, turnstileToken: "ok" })).status,
    ).toBe(200);
    createdEmails.add(gmail("g19"));
    expect(mocks.conversion.mock.calls[0]![0].marketingConsent).toBe(true);
  });

  it("provedor desligado depois do callback: o cadastro não conclui", async () => {
    const { browser } = await socialFlow("google", googleClaims(sub("g20")), {
      cadastro: TRIAL,
    });
    process.env.SOCIAL_LOGIN_GOOGLE_ENABLED = "false";
    expect(
      (await signupForm(browser, { ...FORM, turnstileToken: "ok" })).status,
    ).toBe(410);
    expect(await userByEmail(gmail("g20"))).toBeNull();
  });
});

describe("076.5 camada de criação (defesa além da leitura do ticket)", () => {
  it("consumo exige o vínculo do MESMO navegador, mesmo com o ticket já lido", async () => {
    const { browser } = await socialFlow("google", googleClaims(sub("g50")), {
      cadastro: TRIAL,
    });
    const read = await readSocialSignupTicket({
      cookieHeader: browser.header(),
    });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const input = {
      ticket: read.ticket,
      email: gmail("g50"),
      organizationName: "Escritório",
      adult: { birthDate: null, declaredAt: new Date() },
      consent: { ipTruncated: null, userAgent: null },
      agreementCode: "PARCEIRO",
    };
    expect(
      await createSocialSignupAccount({ ...input, binding: newSocialSecret() }),
    ).toEqual({ ok: false, reason: "ticket" });
    expect(await userByEmail(gmail("g50"))).toBeNull();
    // Com o vínculo certo, cria uma vez; repetir não cria outra.
    const ok = await createSocialSignupAccount({
      ...input,
      binding: read.binding,
    });
    expect(ok.ok).toBe(true);
    createdEmails.add(gmail("g50"));
    expect(
      await createSocialSignupAccount({ ...input, binding: read.binding }),
    ).toEqual({ ok: false, reason: "ticket" });
    expect(await prisma.user.count({ where: { email: gmail("g50") } })).toBe(1);
    // Feature-078: o código do convênio fica no rascunho.
    expect(
      await prisma.saasSignupDraft.findFirstOrThrow({
        where: { user: { email: gmail("g50") } },
      }),
    ).toMatchObject({ agreementCode: "PARCEIRO" });
  });
});

describe("076.5 e-mail não comprovado: conta só depois do código", () => {
  it("Microsoft corporativa: código para o e-mail, nenhuma conta antes, conta depois do código certo", async () => {
    const { browser } = await socialFlow("microsoft", msClaims(sub("m1")), {
      cadastro: TRIAL,
    });
    const first = await signupForm(browser, { ...FORM, turnstileToken: "ok" });
    expect(first).toEqual({
      status: 200,
      body: { ok: true, step: "codigo", email: work("m1") },
    });
    // Nenhum usuário existe antes da prova de posse (sem tomada antecipada).
    expect(await userByEmail(work("m1"))).toBeNull();
    const code = lastCodeFor(work("m1"));
    expect(code).toMatch(/^\d{6}$/);
    // O código não fica em claro no banco.
    const row = await prisma.socialAuthTicket.findFirst({
      where: { subject: sub("m1") },
    });
    expect(JSON.stringify(row)).not.toContain(code!);

    const wrong = code === "000000" ? "111111" : "000000";
    expect((await signupForm(browser, { ...FORM, code: wrong })).status).toBe(
      400,
    );
    expect(await userByEmail(work("m1"))).toBeNull();

    const ok = await signupForm(browser, { ...FORM, code: code! });
    expect(ok.status).toBe(200);
    expect(ok.body.step).toBe("entrar");
    createdEmails.add(work("m1"));
    const user = await userByEmail(work("m1"));
    expect(user!.emailVerifiedAt).not.toBeNull();
    expect(user!.password).toBeNull();
    expect(user!.identities[0]).toMatchObject({
      provider: "microsoft",
      issuer: `${MS}/${WORK_TID}/v2.0`,
      emailOwnershipProven: false,
    });
    await consume(browser);
    expect(browser.hasSession()).toBe(true);
  });

  it("limite de tentativas: depois de 5 erros nem o código certo vale", async () => {
    const { browser } = await socialFlow("microsoft", msClaims(sub("m2")), {
      cadastro: TRIAL,
    });
    await signupForm(browser, { ...FORM, turnstileToken: "ok" });
    const code = lastCodeFor(work("m2"))!;
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < SOCIAL_SIGNUP_CODE_MAX_ATTEMPTS; i++) {
      expect((await signupForm(browser, { ...FORM, code: wrong })).status).toBe(
        400,
      );
    }
    expect((await signupForm(browser, { ...FORM, code })).status).toBe(400);
    expect(await userByEmail(work("m2"))).toBeNull();
  });

  it("e-mail de conta EXISTENTE: mesma resposta, nenhum código, aviso ao dono, nada vinculado", async () => {
    const existing = await prisma.user.create({
      data: {
        email: work("m3"),
        password: await bcrypt.hash("x".repeat(20), 4),
        name: "Existente",
        role: "colaborador",
        emailVerifiedAt: new Date(),
      },
    });
    createdEmails.add(existing.email);
    const { browser, location } = await socialFlow(
      "microsoft",
      msClaims(sub("m3")),
      { cadastro: TRIAL },
    );
    // Mesmo destino de e-mail livre: o provedor não comprovou o e-mail.
    expect(pathOf(location)).toBe("/cadastro/social");
    const res = await signupForm(browser, { ...FORM, turnstileToken: "ok" });
    expect(res).toEqual({
      status: 200,
      body: { ok: true, step: "codigo", email: work("m3") },
    });
    expect(lastCodeFor(work("m3"))).toBeNull();
    const sent = mocks.sendEmail.mock.calls.map((c) => c[0]);
    expect(
      sent.some((o) => o.to === work("m3") && /já tem conta/i.test(o.subject)),
    ).toBe(true);
    for (const guess of ["000000", "123456"]) {
      expect((await signupForm(browser, { ...FORM, code: guess })).status).toBe(
        400,
      );
    }
    expect(
      await prisma.userIdentity.count({ where: { userId: existing.id } }),
    ).toBe(0);
    expect(await prisma.user.count({ where: { email: work("m3") } })).toBe(1);
  });

  it("provedor sem e-mail: a pessoa digita, confirma pelo código e a conta nasce com esse e-mail", async () => {
    const { browser } = await socialFlow(
      "microsoft",
      msClaims(sub("m4"), { email: undefined }),
      { cadastro: TRIAL },
    );
    const missing = await signupForm(browser, {
      ...FORM,
      turnstileToken: "ok",
    });
    expect(missing.status).toBe(400);
    expect(missing.body.needsEmail).toBe(true);
    const typed = `${sub("m4")}@digitado.example`;
    const sent = await signupForm(browser, {
      ...FORM,
      email: typed,
      turnstileToken: "ok",
    });
    expect(sent.body.step).toBe("codigo");
    const code = lastCodeFor(typed)!;
    const ok = await signupForm(browser, { ...FORM, email: typed, code });
    expect(ok.status).toBe(200);
    createdEmails.add(typed);
    const user = await userByEmail(typed);
    expect(user!.identities[0]!.emailAtLink).toBeNull();
  });

  it("o e-mail do provedor não pode ser trocado no corpo", async () => {
    const { browser } = await socialFlow("microsoft", msClaims(sub("m5")), {
      cadastro: TRIAL,
    });
    const res = await signupForm(browser, {
      ...FORM,
      email: "outra@exemplo.test",
      turnstileToken: "ok",
    });
    expect(res.status).toBe(400);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("Google com e-mail fora do Gmail também passa pelo código", async () => {
    const { browser } = await socialFlow(
      "google",
      googleClaims(sub("g30"), { email: `${sub("g30")}@externo.example` }),
      { cadastro: TRIAL },
    );
    const res = await signupForm(browser, { ...FORM, turnstileToken: "ok" });
    expect(res.body.step).toBe("codigo");
    expect(await userByEmail(`${sub("g30")}@externo.example`)).toBeNull();
  });
});

describe("076.5 teste gratuito: registro anti-repetição inclui a identidade", () => {
  it("identidade que já usou o teste em outra conta é reconhecida na concessão", async () => {
    const disable = await enableTrialClaimsForTests(prisma);
    const product = await prisma.saasProduct.create({
      data: { key: `${RUN}-produto`, name: `${RUN} produto` },
    });
    try {
      const { browser } = await socialFlow("google", googleClaims(sub("g40")), {
        cadastro: TRIAL,
      });
      expect(
        (await signupForm(browser, { ...FORM, turnstileToken: "ok" })).status,
      ).toBe(200);
      createdEmails.add(gmail("g40"));
      const user = (await userByEmail(gmail("g40")))!;
      const gate = await trialClaimGateForUser(prisma, user.id);
      expect(gate.mode).toBe("enforce");
      if (gate.mode !== "enforce") return;
      expect(gate.claims.map((c) => c.kind).sort()).toEqual([
        "email",
        "provider",
      ]);

      // Simula a concessão anterior só da IDENTIDADE (outra conta, outro e-mail).
      const providerOnly = {
        mode: "enforce" as const,
        claims: gate.claims.filter((c) => c.kind === "provider"),
      };
      const now = new Date();
      await saasTransaction(prisma, (tx) =>
        recordTrialClaims(tx, product.id, providerOnly, now),
      );
      const decision = await saasTransaction(prisma, (tx) =>
        trialDecision(tx, product.id, gate, now),
      );
      expect(decision).toBe("already_used");
    } finally {
      await prisma.saasTrialClaim.deleteMany({
        where: { productId: product.id },
      });
      await prisma.saasProduct.delete({ where: { id: product.id } });
      await disable();
    }
  });
});
