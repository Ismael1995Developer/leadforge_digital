/**
 * Feature-076.4 — login social de ponta a ponta pelo handler real do Auth.js
 * (`/api/auth/[...nextauth]`, com o contexto da 076.4), no banco de teste.
 *
 * VALIDAÇÃO SIMULADA: Google e Microsoft são provedores falsos servidos por um
 * `fetch` trocado (discovery, token, chaves públicas). Nenhuma chamada sai da
 * máquina e nenhuma conta real é usada. O login real com contas de
 * desenvolvimento fica para antes de ligar as flags (076.9).
 *
 * Cobre: o callback nunca abre sessão; ticket de uso único amarrado à
 * finalidade e ao navegador; consumo atômico, prazo, replay e corrida; cookies
 * e destinos; recusas (Master, agência, IA, inativo, tenant inativo, provedor
 * desligado, assinatura falsa, state adulterado); 2FA com a régua do login com
 * senha; nada de vínculo por e-mail; nenhum token do provedor guardado; e a
 * regressão do login com senha e do `checkout-ticket`.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Front_End/src/auth.social.integration.test.ts --maxWorkers=1
 */

import { randomUUID } from "node:crypto";

import bcrypt from "bcryptjs";
import { authenticator } from "otplib";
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
  };
  Object.assign(process.env, env);
  return env;
});

vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));

import { prisma } from "@backend/lib/prisma";
import { encryptTotpSecret, hashBackupCodes } from "@backend/lib/2fa/service";
import { TRUST_COOKIE, signTrustToken } from "@backend/lib/2fa/trusted-device";
import {
  issueCheckoutLoginTicket,
  CHECKOUT_TICKET_COOKIE,
} from "@backend/lib/auth/checkout-ticket";
import { clearRemoteJwksCache } from "@backend/lib/auth/social/id-token";
import { socialTicketState } from "@backend/lib/auth/social/flow";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { socialSecretHash } from "@backend/lib/auth/social/ticket";
import { getDefaultTenantId } from "@backend/lib/tenant/default";
import { LEGISPRO_ENTRY_PATH } from "@backend/lib/auth/social/cookies";
import { requireTestDatabaseUrl } from "../../test/guard-database";
import { POST } from "./app/api/auth/[...nextauth]/route";
import { buildSocialProviders, isProviderAccount } from "./auth.social";
import {
  approve,
  BASE,
  Browser,
  callback,
  codes,
  consume,
  csrf,
  fakeFetch,
  googleClaims,
  issuedTokens,
  MS,
  msClaims,
  ORIGIN,
  pathOf,
  session,
  signinAt,
  socialFlow,
  start,
  strangerKey,
  usedIps,
  WORK_TID,
} from "./auth.social.test-support";

requireTestDatabaseUrl();

const RUN = `t764${Date.now()}`;
const PASSWORD = "s".repeat(24);

// ------------------------------------------------------------- dados ------
const userIds: string[] = [];
const tenantIds: string[] = [];
let clientTenantId = "";

async function makeUser(opts: {
  tag: string;
  tenant?: "client" | "agency" | "inactive" | "none";
  identity?: { provider: "google" | "microsoft"; subject: string };
  data?: Record<string, unknown>;
  /** 076.8: conta de cadastro SaaS (rascunho), ainda sem escritório. */
  saasSignup?: boolean;
}) {
  const user = await prisma.user.create({
    data: {
      email: `${RUN}-${opts.tag}@exemplo.test`,
      password: await bcrypt.hash(PASSWORD, 4),
      name: `Pessoa ${opts.tag}`,
      role: "admin",
      emailVerifiedAt: new Date(),
      adultDeclaredAt: new Date(),
      ...opts.data,
    },
  });
  userIds.push(user.id);
  const tenant = opts.tenant ?? "client";
  if (tenant === "client") {
    await prisma.tenantMembership.create({
      data: { tenantId: clientTenantId, userId: user.id },
    });
  } else if (tenant === "inactive") {
    const t = await prisma.tenant.create({
      data: { slug: `${RUN}-off-${opts.tag}`, name: "Inativo", active: false },
    });
    tenantIds.push(t.id);
    await prisma.tenantMembership.create({
      data: { tenantId: t.id, userId: user.id },
    });
  } else if (tenant === "agency") {
    await prisma.tenantMembership.create({
      data: { tenantId: getDefaultTenantId(), userId: user.id },
    });
  }
  if (opts.saasSignup) {
    await prisma.saasSignupDraft.create({
      data: {
        userId: user.id,
        organizationName: "Escritório 076.8",
        productKey: "erp_juridico",
        intent: "trial",
      },
    });
  }
  if (opts.identity) {
    await prisma.userIdentity.create({
      data: {
        userId: user.id,
        provider: opts.identity.provider,
        issuer:
          opts.identity.provider === "google"
            ? "https://accounts.google.com"
            : `${MS}/${WORK_TID}/v2.0`,
        subject: opts.identity.subject,
      },
    });
  }
  return user;
}

async function tickets(userId: string) {
  return prisma.socialAuthTicket.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
  });
}

beforeAll(async () => {
  const t = await prisma.tenant.create({
    data: { slug: `${RUN}-cliente`, name: "Escritório cliente" },
  });
  tenantIds.push(t.id);
  clientTenantId = t.id;
  await prisma.tenant.upsert({
    where: { id: getDefaultTenantId() },
    update: {},
    create: {
      id: getDefaultTenantId(),
      slug: `${RUN}-agencia`,
      name: "Agência",
    },
  });
});

beforeEach(() => {
  codes.clear();
  clearRemoteJwksCache();
  vi.stubGlobal("fetch", fakeFetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(process.env, ENV);
});

afterAll(async () => {
  // Nenhum token do provedor ficou no banco (nem em ticket, identidade ou trilha).
  const dump = JSON.stringify([
    await prisma.socialAuthTicket.findMany({
      where: { userId: { in: userIds } },
    }),
    await prisma.userIdentity.findMany({ where: { userId: { in: userIds } } }),
    await prisma.userAccessEvent.findMany({
      where: { userId: { in: userIds } },
    }),
    await prisma.userActivityEvent.findMany({
      where: { userId: { in: userIds } },
    }),
  ]);
  for (const t of issuedTokens) expect(dump).not.toContain(t);

  await prisma.socialAuthTicket.deleteMany({
    where: {
      OR: [{ userId: { in: userIds } }, { subject: { startsWith: RUN } }],
    },
  });
  await prisma.userAccessEvent.deleteMany({
    where: {
      OR: [
        { userId: { in: userIds } },
        // Falha com senha grava só o e-mail tentado (sem userId).
        { emailAttempted: { startsWith: RUN.toLowerCase() } },
      ],
    },
  });
  await prisma.userActivityEvent.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.rateLimitBucket.deleteMany({
    where: {
      OR: [
        { key: { contains: RUN } },
        { key: { startsWith: "social-ticket:" } },
        ...[...usedIps].map((ip) => ({ key: { endsWith: `:${ip}` } })),
      ],
    },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

/** Login com senha pelo handler real (Credentials). */
async function passwordLogin(
  b: Browser,
  email: string,
  password: string,
  token?: string,
) {
  const csrfToken = await csrf(b);
  const res = await POST(
    new NextRequest(`${BASE}/callback/credentials`, {
      method: "POST",
      headers: b.headers({
        "content-type": "application/x-www-form-urlencoded",
      }),
      body: new URLSearchParams({
        csrfToken,
        email,
        password,
        ...(token ? { token } : {}),
      }),
    }),
  );
  b.store(res);
  return res;
}

// ================================================================ testes ==

describe("076.4 o callback nunca abre sessão", () => {
  it("Google vinculado: callback grava ticket e redireciona; a sessão nasce só no social-ticket", async () => {
    const sub = `${RUN}g1`;
    const user = await makeUser({
      tag: "g1",
      identity: { provider: "google", subject: sub },
    });
    const { browser, location } = await socialFlow("google", googleClaims(sub));

    expect(pathOf(location)).toBe("/login/social");
    expect(browser.hasSession()).toBe(false);
    expect(browser.jar.has("lf_social_ticket")).toBe(true);
    const [ticket] = await tickets(user.id);
    expect(ticket).toMatchObject({
      purpose: "login",
      provider: "google",
      usedAt: null,
    });
    expect(ticket!.expiresAt.getTime() - ticket!.createdAt.getTime()).toBe(
      5 * 60 * 1000,
    );
    // Só o hash do valor do cookie está no banco.
    expect(ticket!.tokenHash).toBe(
      socialSecretHash(
        decodeURIComponent(browser.jar.get("lf_social_ticket")!),
      ),
    );
    expect(ticket!.browserBindingHash).toBe(
      socialSecretHash(decodeURIComponent(browser.jar.get("lf_social_bind")!)),
    );

    expect(await socialTicketState({ cookieHeader: browser.header() })).toEqual(
      { status: "ready", needsCode: false },
    );

    const res = await consume(browser);
    expect(res.status).toBe(302);
    expect(browser.hasSession()).toBe(true);
    // Cookies do fluxo apagados depois do consumo.
    expect(
      [...browser.jar.keys()].some((k) => k.startsWith("lf_social_")),
    ).toBe(false);

    const s = await session(browser);
    expect(s?.user).toMatchObject({
      id: user.id,
      tenantId: clientTenantId,
      role: "admin",
    });
    expect(JSON.stringify(s)).not.toMatch(/access-|refresh-|eyJ/);

    const [used] = await tickets(user.id);
    expect(used!.usedAt).not.toBeNull();
    const identity = await prisma.userIdentity.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(identity.lastUsedAt).not.toBeNull();
    const access = await prisma.userAccessEvent.findFirstOrThrow({
      where: { userId: user.id, kind: "LOGIN_SUCCESS" },
    });
    expect(access.emailAttempted).toBeNull();
    expect(
      await prisma.userActivityEvent.count({
        where: { userId: user.id, type: "LOGIN", entity: "UserIdentity" },
      }),
    ).toBe(1);
  });

  it("Microsoft corporativa vinculada entra pelo mesmo caminho", async () => {
    const sub = `${RUN}m1`;
    const user = await makeUser({
      tag: "m1",
      identity: { provider: "microsoft", subject: sub },
    });
    const { browser, location } = await socialFlow("microsoft", msClaims(sub));
    expect(pathOf(location)).toBe("/login/social");
    await consume(browser);
    expect((await session(browser))?.user).toMatchObject({ id: user.id });
  });

  it("defesa extra: conta OAuth/OIDC nunca vira sessão pelo jwt", () => {
    expect(isProviderAccount({ type: "oidc" })).toBe(true);
    expect(isProviderAccount({ type: "oauth" })).toBe(true);
    expect(isProviderAccount({ type: "credentials" })).toBe(false);
    expect(isProviderAccount(null)).toBe(false);
  });

  it("destino interno guardado no início vale só pela lista fechada", async () => {
    const ok = new Browser();
    await start(ok, "google", "/conta/assinatura");
    expect(decodeURIComponent(ok.jar.get("lf_social_next")!)).toBe(
      "/conta/assinatura",
    );
    const evil = new Browser();
    await start(evil, "google", "https://evil.example/x");
    expect(evil.jar.has("lf_social_next")).toBe(false);
  });
});

describe("076.4 ticket: uso único, prazo, finalidade e navegador", () => {
  it("replay: o mesmo ticket depois de usado não abre outra sessão", async () => {
    const sub = `${RUN}r1`;
    await makeUser({
      tag: "r1",
      identity: { provider: "google", subject: sub },
    });
    const { browser } = await socialFlow("google", googleClaims(sub));
    const copy = browser.clone();
    await consume(browser);
    expect(browser.hasSession()).toBe(true);
    await consume(copy);
    expect(copy.hasSession()).toBe(false);
  });

  it("corrida: 5 consumos simultâneos do mesmo ticket abrem uma sessão só", async () => {
    const sub = `${RUN}c1`;
    const user = await makeUser({
      tag: "c1",
      identity: { provider: "google", subject: sub },
    });
    const { browser } = await socialFlow("google", googleClaims(sub));
    const copies = [0, 1, 2, 3, 4].map(() => browser.clone());
    await Promise.all(copies.map((c) => consume(c)));
    expect(copies.filter((c) => c.hasSession())).toHaveLength(1);
    expect(
      await prisma.userAccessEvent.count({
        where: { userId: user.id, kind: "LOGIN_SUCCESS" },
      }),
    ).toBe(1);
  });

  it("outro navegador (sem o mesmo vínculo) não usa o ticket", async () => {
    const sub = `${RUN}b1`;
    const user = await makeUser({
      tag: "b1",
      identity: { provider: "google", subject: sub },
    });
    const { browser } = await socialFlow("google", googleClaims(sub));
    const thief = new Browser();
    await start(thief, "google"); // vínculo próprio, diferente
    thief.jar.set("lf_social_ticket", browser.jar.get("lf_social_ticket")!);
    await consume(thief);
    expect(thief.hasSession()).toBe(false);
    const noBind = new Browser();
    noBind.jar.set("lf_social_ticket", browser.jar.get("lf_social_ticket")!);
    await consume(noBind);
    expect(noBind.hasSession()).toBe(false);
    // O dono legítimo ainda consegue: as tentativas não consumiram o ticket.
    expect((await tickets(user.id))[0]!.usedAt).toBeNull();
    await consume(browser);
    expect(browser.hasSession()).toBe(true);
  });

  it("ticket vencido não vale", async () => {
    const sub = `${RUN}e1`;
    const user = await makeUser({
      tag: "e1",
      identity: { provider: "google", subject: sub },
    });
    const { browser } = await socialFlow("google", googleClaims(sub));
    const past = new Date(Date.now() - 6 * 60 * 1000);
    await prisma.socialAuthTicket.updateMany({
      where: { userId: user.id },
      data: {
        createdAt: past,
        expiresAt: new Date(past.getTime() + 5 * 60 * 1000),
      },
    });
    expect(await socialTicketState({ cookieHeader: browser.header() })).toEqual(
      { status: "invalid" },
    );
    await consume(browser);
    expect(browser.hasSession()).toBe(false);
  });

  it("finalidade: ticket de cadastro ou de vínculo não abre sessão", async () => {
    const sub = `${RUN}p1`;
    const user = await makeUser({
      tag: "p1",
      identity: { provider: "google", subject: sub },
    });
    const { browser } = await socialFlow("google", googleClaims(sub));
    await prisma.socialAuthTicket.updateMany({
      where: { userId: user.id },
      data: { purpose: "link" },
    });
    await consume(browser);
    expect(browser.hasSession()).toBe(false);
  });

  it("sem o cookie de vínculo no callback: nada é gravado e a pessoa recomeça", async () => {
    const sub = `${RUN}n1`;
    const user = await makeUser({
      tag: "n1",
      identity: { provider: "google", subject: sub },
    });
    const { browser, location } = await socialFlow(
      "google",
      googleClaims(sub),
      { skipStart: true },
    );
    expect(pathOf(location)).toBe("/login?social=expirado");
    expect(browser.hasSession()).toBe(false);
    expect(await tickets(user.id)).toHaveLength(0);
  });

  it("state adulterado: o Auth.js recusa antes do nosso callback", async () => {
    const sub = `${RUN}s1`;
    const user = await makeUser({
      tag: "s1",
      identity: { provider: "google", subject: sub },
    });
    const { browser, location } = await socialFlow(
      "google",
      googleClaims(sub),
      { tamperState: true },
    );
    expect(location.pathname).not.toBe("/login/social");
    expect(browser.hasSession()).toBe(false);
    expect(await tickets(user.id)).toHaveLength(0);
  });

  it("assinatura de outra chave: recusa genérica, sem ticket", async () => {
    const sub = `${RUN}k1`;
    const user = await makeUser({
      tag: "k1",
      identity: { provider: "google", subject: sub },
    });
    const { location } = await socialFlow("google", googleClaims(sub), {
      key: strangerKey.privateKey,
    });
    expect(pathOf(location)).toBe("/login?social=indisponivel");
    expect(await tickets(user.id)).toHaveLength(0);
  });

  it("pessoa cancela no provedor: volta sem sessão", async () => {
    const b = new Browser();
    await start(b, "google");
    const authorize = await signinAt(b, "google");
    const location = await callback(b, "google", {
      error: "access_denied",
      state: authorize.searchParams.get("state")!,
    });
    expect(new URL(location, ORIGIN).pathname).not.toBe("/login/social");
    expect(b.hasSession()).toBe(false);
  });
});

describe("076.4 sem vínculo por e-mail", () => {
  it("identidade nova e e-mail livre: mensagem neutra, nada criado", async () => {
    const sub = `${RUN}novo`;
    const before = await prisma.user.count();
    const { location } = await socialFlow("google", googleClaims(sub));
    expect(pathOf(location)).toBe("/login?social=sem-conta");
    expect(await prisma.user.count()).toBe(before);
    expect(await prisma.userIdentity.count({ where: { subject: sub } })).toBe(
      0,
    );
    expect(
      await prisma.socialAuthTicket.count({ where: { subject: sub } }),
    ).toBe(0);
  });

  it("Gmail comprovado com e-mail de conta existente: avisa, não vincula nem entra", async () => {
    const user = await makeUser({ tag: "x1" });
    const sub = `${RUN}x1g`;
    const { browser, location } = await socialFlow(
      "google",
      googleClaims(sub, {
        email: user.email.toUpperCase().replace("@EXEMPLO.TEST", "@gmail.com"),
      }),
    );
    // e-mail diferente (domínio): ainda sem conta
    expect(pathOf(location)).toBe("/login?social=sem-conta");
    expect(browser.hasSession()).toBe(false);

    const owner = await makeUser({
      tag: "x2",
      data: { email: `${RUN}x2@gmail.com` },
    });
    const r2 = await socialFlow(
      "google",
      googleClaims(`${RUN}x2g`, { email: owner.email.toUpperCase() }),
    );
    expect(pathOf(r2.location)).toBe("/login?social=conta-existente");
    expect(
      await prisma.userIdentity.count({ where: { userId: owner.id } }),
    ).toBe(0);
    expect(await tickets(owner.id)).toHaveLength(0);
  });

  it("Microsoft (e-mail não comprovado) com e-mail de conta existente: mesma mensagem de quem não tem conta", async () => {
    const owner = await makeUser({ tag: "x3" });
    const { location } = await socialFlow(
      "microsoft",
      msClaims(`${RUN}x3m`, { email: owner.email }),
    );
    expect(pathOf(location)).toBe("/login?social=sem-conta");
    expect(
      await prisma.userIdentity.count({ where: { userId: owner.id } }),
    ).toBe(0);
  });
});

describe("076.4 recusas (callback e consumo)", () => {
  it.each([
    ["Master", { data: { isMasterAdmin: true } }],
    ["agente de IA", { data: { kind: "AI" } }],
    ["conta inativa", { data: { active: false } }],
    ["tenant inativo", { tenant: "inactive" as const }],
    ["equipe da agência", { tenant: "agency" as const }],
    [
      "conta antiga sem tenant (cairia na agência)",
      { tenant: "none" as const },
    ],
  ])("%s: recusa genérica, sem ticket, trilha sem e-mail", async (_, opts) => {
    const tag = `rc${randomUUID().slice(0, 6)}`;
    const sub = `${RUN}${tag}`;
    const user = await makeUser({
      tag,
      identity: { provider: "google", subject: sub },
      ...opts,
    });
    const { browser, location } = await socialFlow("google", googleClaims(sub));
    expect(pathOf(location)).toBe("/login?social=indisponivel");
    expect(browser.hasSession()).toBe(false);
    expect(await tickets(user.id)).toHaveLength(0);
    const failed = await prisma.userAccessEvent.findFirstOrThrow({
      where: { userId: user.id, kind: "LOGIN_FAILED" },
    });
    expect(failed.emailAttempted).toBeNull();
  });

  it.each([
    [
      "conta desativada",
      async (id: string) =>
        prisma.user.update({ where: { id }, data: { active: false } }),
    ],
    [
      "virou Master",
      async (id: string) =>
        prisma.user.update({ where: { id }, data: { isMasterAdmin: true } }),
    ],
    [
      "sessões encerradas",
      async (id: string) =>
        prisma.user.update({
          where: { id },
          data: { sessionsValidFrom: new Date(Date.now() + 1000) },
        }),
    ],
    [
      "identidade desvinculada",
      async (id: string) =>
        prisma.userIdentity.deleteMany({ where: { userId: id } }),
    ],
    [
      "provedor desligado",
      async () => {
        process.env.SOCIAL_LOGIN_GOOGLE_ENABLED = "false";
      },
    ],
  ])(
    "mudança entre o callback e o consumo (%s): o ticket não abre sessão",
    async (_, change) => {
      const tag = `mc${randomUUID().slice(0, 6)}`;
      const sub = `${RUN}${tag}`;
      const user = await makeUser({
        tag,
        identity: { provider: "google", subject: sub },
      });
      const { browser } = await socialFlow("google", googleClaims(sub));
      await change(user.id);
      await consume(browser);
      expect(browser.hasSession()).toBe(false);
      expect((await tickets(user.id))[0]?.usedAt ?? null).toBeNull();
    },
  );

  it("provedor desligado no callback: indisponível", async () => {
    const sub = `${RUN}off`;
    const user = await makeUser({
      tag: "off",
      identity: { provider: "google", subject: sub },
    });
    const b = new Browser();
    await start(b, "google");
    const authorize = await signinAt(b, "google");
    const code = approve(authorize, googleClaims(sub));
    process.env.SOCIAL_LOGIN_GOOGLE_ENABLED = "false";
    const location = await callback(b, "google", {
      code,
      state: authorize.searchParams.get("state")!,
    });
    expect(
      new URL(location, ORIGIN).pathname + new URL(location, ORIGIN).search,
    ).toBe("/login?social=indisponivel");
    expect(await tickets(user.id)).toHaveLength(0);
    // O início também recusa o provedor desligado.
    expect((await start(new Browser(), "google")).status).toBe(404);
  });

  it("primeira versão só com Google: sem nenhuma variável da Microsoft, o Google entra e a Microsoft some", async () => {
    delete process.env.SOCIAL_LOGIN_MICROSOFT_ENABLED;
    delete process.env.AUTH_MICROSOFT_ENTRA_ID_ID;
    delete process.env.AUTH_MICROSOFT_ENTRA_ID_SECRET;
    const sub = `${RUN}gonly`;
    await makeUser({
      tag: "gonly",
      identity: { provider: "google", subject: sub },
    });
    const { browser, location } = await socialFlow("google", googleClaims(sub));
    expect(pathOf(location)).toBe("/login/social");
    await consume(browser);
    expect(browser.hasSession()).toBe(true);

    // A lista do Auth.js (montada na subida do processo) só tem o Google.
    expect(
      buildSocialProviders(process.env).map((p) =>
        typeof p === "function" ? null : p.id,
      ),
    ).toEqual(["google"]);
    // A Microsoft não começa; e, mesmo que o processo tenha subido com ela,
    // o callback recusa sem gravar nada.
    expect((await start(new Browser(), "microsoft")).status).toBe(404);
    const msSub = `${RUN}gonly-ms`;
    const msAud = { aud: ENV.AUTH_MICROSOFT_ENTRA_ID_ID };
    const b = new Browser();
    await start(b, "google");
    const authorize = await signinAt(b, "microsoft-entra-id");
    const code = approve(authorize, msClaims(msSub, msAud));
    const loc = await callback(b, "microsoft-entra-id", {
      code,
      state: authorize.searchParams.get("state")!,
    });
    expect(pathOf(new URL(loc, ORIGIN))).toBe("/login?social=indisponivel");
    expect(
      await prisma.socialAuthTicket.count({ where: { subject: msSub } }),
    ).toBe(0);
  });
});

describe("076.4 2FA preservado", () => {
  const secret = authenticator.generateSecret();

  async function twoFactorUser(tag: string, backup?: string) {
    const sub = `${RUN}${tag}`;
    const user = await makeUser({
      tag,
      identity: { provider: "google", subject: sub },
      data: {
        twoFactorEnabled: true,
        twoFactorSecret: encryptTotpSecret(secret),
        twoFactorBackupCodes: backup ? await hashBackupCodes([backup]) : [],
      },
    });
    return { user, sub };
  }

  it("sem código ou com código errado não entra; o ticket continua; com o TOTP entra", async () => {
    const { user, sub } = await twoFactorUser("tf1");
    const { browser } = await socialFlow("google", googleClaims(sub));
    expect(await socialTicketState({ cookieHeader: browser.header() })).toEqual(
      { status: "ready", needsCode: true },
    );
    await consume(browser);
    expect(browser.hasSession()).toBe(false);
    await consume(browser, { token: "000000" });
    expect(browser.hasSession()).toBe(false);
    expect((await tickets(user.id))[0]!.usedAt).toBeNull();
    await consume(browser, { token: authenticator.generate(secret) });
    expect(browser.hasSession()).toBe(true);
  });

  it("código de backup entra e é consumido", async () => {
    const backup = "ABCD-2345";
    const { user, sub } = await twoFactorUser("tf2", backup);
    const { browser } = await socialFlow("google", googleClaims(sub));
    await consume(browser, { token: backup });
    expect(browser.hasSession()).toBe(true);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
        .twoFactorBackupCodes,
    ).toEqual([]);
  });

  it("dispositivo confiável dispensa o código (mesma régua do login com senha)", async () => {
    const { user, sub } = await twoFactorUser("tf3");
    const b = new Browser();
    b.jar.set(TRUST_COOKIE, signTrustToken(user.id));
    await socialFlow("google", googleClaims(sub), { browser: b });
    expect(
      await socialTicketState({
        cookieHeader: b.header(),
        trustToken: b.jar.get(TRUST_COOKIE),
      }),
    ).toEqual({
      status: "ready",
      needsCode: false,
    });
    await consume(b);
    expect(b.hasSession()).toBe(true);
  });

  it("risco no meio da tentativa: o mesmo ticket passa a exigir o código, sem ser consumido", async () => {
    const { user, sub } = await twoFactorUser("tf5");
    const b = new Browser();
    b.jar.set(TRUST_COOKIE, signTrustToken(user.id));
    await socialFlow("google", googleClaims(sub), { browser: b });
    const state = () =>
      socialTicketState({
        cookieHeader: b.header(),
        trustToken: b.jar.get(TRUST_COOKIE),
      });
    expect(await state()).toEqual({ status: "ready", needsCode: false });
    // Três tentativas no contador do login (senha errada em outro lugar).
    for (let i = 0; i < 3; i++) {
      await consumeSharedRateLimit(
        `login:${user.email.toLowerCase()}`,
        8,
        15 * 60 * 1000,
      );
    }
    expect(await state()).toEqual({ status: "ready", needsCode: true });
    await consume(b);
    expect(b.hasSession()).toBe(false);
    expect((await tickets(user.id))[0]!.usedAt).toBeNull();
    await consume(b, { token: authenticator.generate(secret) });
    expect(b.hasSession()).toBe(true);
  });

  it("5 tentativas erradas travam o ticket, mesmo com o código certo depois", async () => {
    const { sub } = await twoFactorUser("tf4");
    const { browser } = await socialFlow("google", googleClaims(sub));
    for (let i = 0; i < 5; i++) await consume(browser, { token: "111111" });
    await consume(browser, { token: authenticator.generate(secret) });
    expect(browser.hasSession()).toBe(false);
  });
});

describe("076.4 regressão: login com senha e checkout-ticket", () => {
  it("senha certa entra com os mesmos claims; errada não", async () => {
    const user = await makeUser({ tag: "pw1" });
    const bad = new Browser();
    await passwordLogin(bad, user.email, "errada");
    expect(bad.hasSession()).toBe(false);
    const ok = new Browser();
    await passwordLogin(ok, user.email, PASSWORD);
    expect(ok.hasSession()).toBe(true);
    expect((await session(ok))?.user).toMatchObject({
      id: user.id,
      tenantId: clientTenantId,
      role: "admin",
    });
  });

  it("conta só social (sem senha) e agente de IA não entram com senha", async () => {
    const social = await makeUser({ tag: "pw2", data: { hasPassword: false } });
    const b1 = new Browser();
    await passwordLogin(b1, social.email, PASSWORD);
    expect(b1.hasSession()).toBe(false);
    const ai = await makeUser({ tag: "pw3", data: { kind: "AI" } });
    const b2 = new Browser();
    await passwordLogin(b2, ai.email, PASSWORD);
    expect(b2.hasSession()).toBe(false);
  });

  it("2FA no login com senha continua exigido", async () => {
    const secret = authenticator.generateSecret();
    const user = await makeUser({
      tag: "pw4",
      data: {
        twoFactorEnabled: true,
        twoFactorSecret: encryptTotpSecret(secret),
      },
    });
    const b = new Browser();
    await passwordLogin(b, user.email, PASSWORD);
    expect(b.hasSession()).toBe(false);
    await passwordLogin(
      b,
      user.email,
      PASSWORD,
      authenticator.generate(secret),
    );
    expect(b.hasSession()).toBe(true);
  });

  it("checkout-ticket continua: entra uma vez, replay não", async () => {
    const user = await makeUser({ tag: "ck1" });
    const raw = await issueCheckoutLoginTicket(prisma, user.id);
    const b = new Browser();
    b.jar.set(CHECKOUT_TICKET_COOKIE, raw);
    const copy = b.clone();
    const csrfToken = await csrf(b);
    const call = (x: Browser, token: string) =>
      POST(
        new NextRequest(`${BASE}/callback/checkout-ticket`, {
          method: "POST",
          headers: x.headers({
            "content-type": "application/x-www-form-urlencoded",
          }),
          body: new URLSearchParams({ csrfToken: token }),
        }),
      ).then((r) => x.store(r));
    await call(b, csrfToken);
    expect(b.hasSession()).toBe(true);
    await call(copy, await csrf(copy));
    expect(copy.hasSession()).toBe(false);
  });

  it("um ticket social não serve no checkout-ticket nem o contrário", async () => {
    const sub = `${RUN}cx`;
    const user = await makeUser({
      tag: "cx",
      identity: { provider: "google", subject: sub },
    });
    const { browser } = await socialFlow("google", googleClaims(sub));
    browser.jar.set(
      CHECKOUT_TICKET_COOKIE,
      browser.jar.get("lf_social_ticket")!,
    );
    const csrfToken = await csrf(browser);
    const res = await POST(
      new NextRequest(`${BASE}/callback/checkout-ticket`, {
        method: "POST",
        headers: browser.headers({
          "content-type": "application/x-www-form-urlencoded",
        }),
        body: new URLSearchParams({ csrfToken }),
      }),
    );
    browser.store(res);
    expect(browser.hasSession()).toBe(false);
    expect((await tickets(user.id))[0]!.usedAt).toBeNull();
  });

  describe("076.8 monitor de acessos: falha de conta conhecida fica no tenant dela", () => {
    const failuresOf = (email: string) =>
      prisma.userAccessEvent.findMany({
        where: { kind: "LOGIN_FAILED", emailAttempted: email.toLowerCase() },
        select: { tenantId: true },
      });

    it("cadastro SaaS sem escritório: senha errada, conta desligada ou sem e-mail confirmado não aparecem na agência", async () => {
      const wrong = await makeUser({
        tag: "mo1",
        tenant: "none",
        saasSignup: true,
      });
      await passwordLogin(new Browser(), wrong.email, "errada-076-8");
      const off = await makeUser({
        tag: "mo2",
        tenant: "none",
        saasSignup: true,
        data: { active: false },
      });
      await passwordLogin(new Browser(), off.email, PASSWORD);
      const unverified = await makeUser({
        tag: "mo3",
        tenant: "none",
        saasSignup: true,
        data: { emailVerifiedAt: null },
      });
      await passwordLogin(new Browser(), unverified.email, PASSWORD);
      for (const u of [wrong, off, unverified]) {
        expect(await failuresOf(u.email)).toEqual([]);
      }
      expect(
        await prisma.userAccessEvent.count({
          where: {
            tenantId: getDefaultTenantId(),
            OR: [
              { emailAttempted: { startsWith: `${RUN.toLowerCase()}-mo` } },
              { userId: { in: [wrong.id, off.id, unverified.id] } },
            ],
          },
        }),
      ).toBe(0);
    });

    it("escritório desativado: a falha fica no próprio escritório, não na agência", async () => {
      const user = await makeUser({ tag: "mo4", tenant: "inactive" });
      await passwordLogin(new Browser(), user.email, "errada-076-8");
      const rows = await failuresOf(user.email);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.tenantId).not.toBe(getDefaultTenantId());
      expect(tenantIds).toContain(rows[0]!.tenantId);
    });

    it("cliente com escritório: igual a antes, no tenant do cliente; conta antiga sem tenant: tenant padrão", async () => {
      const client = await makeUser({ tag: "mo5" });
      await passwordLogin(new Browser(), client.email, "errada-076-8");
      expect(await failuresOf(client.email)).toEqual([
        { tenantId: clientTenantId },
      ]);
      const legacy = await makeUser({ tag: "mo6", tenant: "none" });
      await passwordLogin(new Browser(), legacy.email, "errada-076-8");
      expect(await failuresOf(legacy.email)).toEqual([
        { tenantId: getDefaultTenantId() },
      ]);
    });

    it("pessoa removida do escritório (vínculo desativado): o escritório antigo não vê a falha (076.9)", async () => {
      const removed = await makeUser({ tag: "mo9", saasSignup: true });
      await prisma.tenantMembership.updateMany({
        where: { userId: removed.id },
        data: { active: false },
      });
      await passwordLogin(new Browser(), removed.email, "errada-076-9");
      expect(await failuresOf(removed.email)).toEqual([]);

      const legacy = await makeUser({ tag: "mo10" });
      await prisma.tenantMembership.updateMany({
        where: { userId: legacy.id },
        data: { active: false },
      });
      await passwordLogin(new Browser(), legacy.email, "errada-076-9");
      expect(await failuresOf(legacy.email)).toEqual([
        { tenantId: getDefaultTenantId() },
      ]);
      expect(
        await prisma.userAccessEvent.count({
          where: {
            tenantId: clientTenantId,
            emailAttempted: {
              in: [removed.email.toLowerCase(), legacy.email.toLowerCase()],
            },
          },
        }),
      ).toBe(0);
    });

    it("login social recusado de cadastro SaaS sem escritório não grava na agência", async () => {
      const sub = `${RUN}mo7`;
      const user = await makeUser({
        tag: "mo7",
        tenant: "none",
        saasSignup: true,
        data: { active: false },
        identity: { provider: "google", subject: sub },
      });
      const { location } = await socialFlow("google", googleClaims(sub));
      expect(pathOf(location)).toBe("/login?social=indisponivel");
      expect(
        await prisma.userAccessEvent.count({ where: { userId: user.id } }),
      ).toBe(0);
    });

    it("login social recusado em escritório desativado fica no escritório", async () => {
      const sub = `${RUN}mo8`;
      const user = await makeUser({
        tag: "mo8",
        tenant: "inactive",
        identity: { provider: "google", subject: sub },
      });
      await socialFlow("google", googleClaims(sub));
      const row = await prisma.userAccessEvent.findFirstOrThrow({
        where: { userId: user.id, kind: "LOGIN_FAILED" },
      });
      expect(row.tenantId).not.toBe(getDefaultTenantId());
      expect(tenantIds).toContain(row.tenantId);
    });
  });
});

describe("Bug-047 Google a caminho do LegisPro: a recusa mantém o destino da ponte", () => {
  const bridge = { next: LEGISPRO_ENTRY_PATH };
  /** Destino do callback: caminho, aviso e `next` (só esses parâmetros). */
  const target = (u: URL) => ({
    path: u.pathname,
    social: u.searchParams.get("social"),
    next: u.searchParams.get("next"),
    keys: [...u.searchParams.keys()],
  });

  it("e-mail comprovado de conta existente, vindo da ponte: aviso conta-existente com next da ponte; nada vincula nem entra", async () => {
    const owner = await makeUser({
      tag: "lp1",
      data: { email: `${RUN}lp1@gmail.com` },
    });
    const { browser, location } = await socialFlow(
      "google",
      googleClaims(`${RUN}lp1g`, { email: owner.email }),
      bridge,
    );
    expect(target(location)).toEqual({
      path: "/login",
      social: "conta-existente",
      next: "/api/saas/legispro/entrar",
      keys: ["social", "next"],
    });
    expect(browser.hasSession()).toBe(false);
    expect(browser.jar.has("lf_social_ticket")).toBe(false);
    expect(
      await prisma.userIdentity.count({ where: { userId: owner.id } }),
    ).toBe(0);
    expect(await tickets(owner.id)).toHaveLength(0);

    // Na mesma tela, o login com senha entra (e o formulário segue o `next`).
    const res = await passwordLogin(browser, owner.email, PASSWORD);
    expect(res.status).toBe(302);
    expect(browser.hasSession()).toBe(true);
    expect((await session(browser))?.user).toMatchObject({ id: owner.id });
    // A conta continua sem identidade: o Google só entra depois de vinculado.
    expect(
      await prisma.userIdentity.count({ where: { userId: owner.id } }),
    ).toBe(0);
  });

  it("sem conta e expirado, vindos da ponte: aviso com o next da ponte", async () => {
    const free = await socialFlow(
      "google",
      googleClaims(`${RUN}lp2novo`),
      bridge,
    );
    expect(target(free.location)).toMatchObject({
      social: "sem-conta",
      next: "/api/saas/legispro/entrar",
    });

    // Vínculo do navegador perdido entre o início e a volta do provedor.
    const b = new Browser();
    await start(b, "google", LEGISPRO_ENTRY_PATH);
    b.jar.delete("lf_social_bind");
    const expired = await socialFlow("google", googleClaims(`${RUN}lp2exp`), {
      browser: b,
      skipStart: true,
    });
    expect(target(expired.location)).toMatchObject({
      social: "expirado",
      next: "/api/saas/legispro/entrar",
    });
  });

  it("next adulterado ou fora da lista fechada: o aviso de sempre, sem next", async () => {
    const owner = await makeUser({
      tag: "lp3",
      data: { email: `${RUN}lp3@gmail.com` },
    });
    const claims = () => googleClaims(`${RUN}lp3g`, { email: owner.email });

    // Fora da lista: o início nem grava o cookie.
    for (const next of [
      "https://evil.example/api/saas/legispro/entrar",
      "//evil.example/api/saas/legispro/entrar",
      `${LEGISPRO_ENTRY_PATH}?x=1`,
    ]) {
      const { browser, location } = await socialFlow("google", claims(), {
        next,
      });
      expect(browser.jar.has("lf_social_next")).toBe(false);
      expect(pathOf(location)).toBe("/login?social=conta-existente");
    }
    // Destino interno aceito, mas que não é a ponte: não vai para o aviso.
    const conta = await socialFlow("google", claims(), {
      next: "/conta/assinatura",
    });
    expect(pathOf(conta.location)).toBe("/login?social=conta-existente");

    // Cookie plantado à mão, fora do caminho exato da ponte: ignorado.
    for (const forged of [
      "https://evil.example/",
      `${LEGISPRO_ENTRY_PATH}/../../x`,
      `${LEGISPRO_ENTRY_PATH}&next=//evil.example`,
    ]) {
      const b = new Browser();
      await start(b, "google");
      b.jar.set("lf_social_next", encodeURIComponent(forged));
      const { location } = await socialFlow("google", claims(), {
        browser: b,
        skipStart: true,
      });
      expect(pathOf(location)).toBe("/login?social=conta-existente");
    }
  });

  it("identidade já vinculada a conta apta, vinda da ponte: /login/social e depois a ponte", async () => {
    const sub = `${RUN}lp4`;
    const user = await makeUser({
      tag: "lp4",
      identity: { provider: "google", subject: sub },
    });
    const { browser, location } = await socialFlow(
      "google",
      googleClaims(sub),
      bridge,
    );
    expect(pathOf(location)).toBe("/login/social");
    // A tela /login/social lê este cookie (safeNextPath) e segue para a ponte.
    expect(decodeURIComponent(browser.jar.get("lf_social_next")!)).toBe(
      LEGISPRO_ENTRY_PATH,
    );
    expect(await socialTicketState({ cookieHeader: browser.header() })).toEqual(
      { status: "ready", needsCode: false },
    );
    await consume(browser);
    expect(browser.hasSession()).toBe(true);
    expect((await session(browser))?.user).toMatchObject({ id: user.id });
  });

  it.each([
    ["Master", { data: { isMasterAdmin: true } }],
    ["agente de IA", { data: { kind: "AI" } }],
    ["conta inativa", { data: { active: false } }],
    ["equipe da agência", { tenant: "agency" }],
  ] as [string, { data?: Record<string, unknown>; tenant?: "agency" }][])(
    "%s vinda da ponte continua recusada: aviso genérico com o next, sem ticket nem vínculo",
    async (_, opts) => {
      const tag = `lr${randomUUID().slice(0, 6)}`;
      const sub = `${RUN}${tag}`;
      const linked = await makeUser({
        tag,
        identity: { provider: "google", subject: sub },
        ...opts,
      });
      const r1 = await socialFlow("google", googleClaims(sub), bridge);
      expect(target(r1.location)).toMatchObject({
        social: "indisponivel",
        next: "/api/saas/legispro/entrar",
      });
      expect(r1.browser.hasSession()).toBe(false);
      expect(await tickets(linked.id)).toHaveLength(0);

      // Sem identidade, com o e-mail comprovado: aviso, nunca vínculo.
      const owner = await makeUser({
        tag: `${tag}e`,
        data: { email: `${RUN}${tag}e@gmail.com`, ...opts.data },
        tenant: opts.tenant,
      });
      const r2 = await socialFlow(
        "google",
        googleClaims(`${RUN}${tag}eg`, { email: owner.email }),
        bridge,
      );
      expect(target(r2.location)).toMatchObject({
        social: "conta-existente",
        next: "/api/saas/legispro/entrar",
      });
      expect(r2.browser.hasSession()).toBe(false);
      expect(
        await prisma.userIdentity.count({ where: { userId: owner.id } }),
      ).toBe(0);
      expect(await tickets(owner.id)).toHaveLength(0);
    },
  );

  it("erro inesperado no callback, vindo da ponte: aviso genérico com o next, sem ticket", async () => {
    const sub = `${RUN}lp5`;
    const user = await makeUser({
      tag: "lp5",
      identity: { provider: "google", subject: sub },
    });
    const spy = vi
      .spyOn(prisma.userIdentity, "findUnique")
      .mockRejectedValueOnce(new Error("falha simulada do banco"));
    try {
      const { browser, location } = await socialFlow(
        "google",
        googleClaims(sub),
        bridge,
      );
      expect(spy).toHaveBeenCalled();
      expect(target(location)).toMatchObject({
        social: "indisponivel",
        next: "/api/saas/legispro/entrar",
      });
      expect(browser.hasSession()).toBe(false);
      expect(await tickets(user.id)).toHaveLength(0);
    } finally {
      spy.mockRestore();
    }
    // Fora da ponte, o mesmo erro volta ao aviso de sempre.
    const again = vi
      .spyOn(prisma.userIdentity, "findUnique")
      .mockRejectedValueOnce(new Error("falha simulada do banco"));
    try {
      const { location } = await socialFlow("google", googleClaims(sub));
      expect(pathOf(location)).toBe("/login?social=indisponivel");
    } finally {
      again.mockRestore();
    }
  });
});
