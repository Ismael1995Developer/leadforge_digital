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

import {
  createHash,
  generateKeyPairSync,
  randomInt,
  randomUUID,
  sign,
} from "node:crypto";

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
import {
  GOOGLE_JWKS_URL,
  clearRemoteJwksCache,
  microsoftJwksUrl,
} from "@backend/lib/auth/social/id-token";
import { socialTicketState } from "@backend/lib/auth/social/flow";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { socialSecretHash } from "@backend/lib/auth/social/ticket";
import { getDefaultTenantId } from "@backend/lib/tenant/default";
import { requireTestDatabaseUrl } from "../../test/guard-database";
import { GET, POST } from "./app/api/auth/[...nextauth]/route";
import { POST as iniciar } from "./app/api/auth/social/iniciar/route";
import { isProviderAccount } from "./auth.social";

requireTestDatabaseUrl();

const ORIGIN = ENV.AUTH_URL;
const BASE = `${ORIGIN}/api/auth`;
const MS = "https://login.microsoftonline.com";
const WORK_TID = "11111111-2222-4333-8444-555555555555";
const RUN = `t764${Date.now()}`;
const PASSWORD = "s".repeat(24);

// ------------------------------------------------------ provedor falso ----
const idpKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const strangerKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicJwks = {
  keys: [
    {
      ...idpKey.publicKey.export({ format: "jwk" }),
      kid: "k1",
      alg: "RS256",
      use: "sig",
    },
  ],
};
const b64u = (v: Buffer | string) => Buffer.from(v).toString("base64url");
function signJwt(claims: Record<string, unknown>, key = idpKey.privateKey) {
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "k1" }));
  const body = b64u(JSON.stringify(claims));
  return `${head}.${body}.${b64u(sign("sha256", Buffer.from(`${head}.${body}`), key))}`;
}

type ClaimsFn = (ctx: { nonce: string | null }) => Record<string, unknown>;
const codes = new Map<
  string,
  {
    challenge: string | null;
    nonce: string | null;
    claims: ClaimsFn;
    key: typeof idpKey.privateKey;
  }
>();
/** Tokens que o provedor falso entregou: nenhum pode aparecer no banco. */
const issuedTokens: string[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function discovery(issuer: string, base: string, jwksUri: string) {
  return {
    issuer,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/token`,
    userinfo_endpoint: `${base}/userinfo`,
    jwks_uri: jwksUri,
    response_types_supported: ["code"],
    id_token_signing_alg_values_supported: ["RS256"],
    code_challenge_methods_supported: ["S256"],
  };
}

async function fakeFetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(
    typeof input === "string" || input instanceof URL ? input : input.url,
  );
  if (
    url.href === "https://accounts.google.com/.well-known/openid-configuration"
  ) {
    return json(
      discovery(
        "https://accounts.google.com",
        "https://oauth2.googleapis.com",
        GOOGLE_JWKS_URL,
      ),
    );
  }
  if (
    url.href === GOOGLE_JWKS_URL ||
    /^\/[^/]+\/discovery\/v2\.0\/keys$/.test(url.pathname)
  ) {
    return json(publicJwks);
  }
  const ms = /^\/([^/]+)\/v2\.0\/\.well-known\/openid-configuration$/.exec(
    url.pathname,
  );
  if (url.origin === MS && ms) {
    const t = ms[1]!;
    return json(
      discovery(
        t === "common" ? `${MS}/{tenantid}/v2.0` : `${MS}/${t}/v2.0`,
        `${MS}/${t}/oauth2/v2.0`,
        microsoftJwksUrl(t),
      ),
    );
  }
  if (url.pathname.endsWith("/token") && init?.method === "POST") {
    const body = new URLSearchParams(String(init.body));
    const issued = codes.get(body.get("code") ?? "");
    if (!issued) return json({ error: "invalid_grant" }, 400);
    codes.delete(body.get("code")!);
    const verifier = body.get("code_verifier");
    const proof = verifier
      ? createHash("sha256").update(verifier).digest("base64url")
      : null;
    if (!issued.challenge || proof !== issued.challenge)
      return json({ error: "invalid_grant" }, 400);
    const access = `access-${randomUUID()}`;
    const refresh = `refresh-${randomUUID()}`;
    const idToken = signJwt(issued.claims({ nonce: issued.nonce }), issued.key);
    issuedTokens.push(access, refresh, idToken);
    return json({
      access_token: access,
      refresh_token: refresh,
      token_type: "Bearer",
      expires_in: 3600,
      id_token: idToken,
    });
  }
  return new Response("not found", { status: 404 });
}

const now = () => Math.floor(Date.now() / 1000);
const googleClaims =
  (sub: string, over: Record<string, unknown> = {}): ClaimsFn =>
  ({ nonce }) => ({
    iss: "https://accounts.google.com",
    aud: ENV.AUTH_GOOGLE_ID,
    azp: ENV.AUTH_GOOGLE_ID,
    sub,
    email: `${sub}@gmail.com`,
    email_verified: true,
    name: "Pessoa Exemplo",
    iat: now(),
    exp: now() + 600,
    nonce,
    ...over,
  });
const msClaims =
  (sub: string, over: Record<string, unknown> = {}): ClaimsFn =>
  ({ nonce }) => ({
    iss: `${MS}/${WORK_TID}/v2.0`,
    aud: ENV.AUTH_MICROSOFT_ENTRA_ID_ID,
    tid: WORK_TID,
    sub,
    email: `${sub}@empresa.example`,
    name: "Pessoa Exemplo",
    iat: now(),
    exp: now() + 600,
    nonce,
    ...over,
  });

// ---------------------------------------------------------- navegador -----
/** IPs usados: as chaves de limite deles saem no fim (nada vaza para outra execução). */
const usedIps = new Set<string>();
function randomIp(): string {
  const ip = `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;
  usedIps.add(ip);
  return ip;
}
class Browser {
  jar = new Map<string, string>();
  ip = randomIp();
  header() {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  store(res: Response) {
    for (const raw of res.headers.getSetCookie()) {
      const [pair, ...attrs] = raw.split(";");
      const eq = pair!.indexOf("=");
      const name = pair!.slice(0, eq).trim();
      const value = pair!.slice(eq + 1).trim();
      const gone = attrs.some((a) =>
        /max-age=0|expires=thu, 01 jan 1970/i.test(a),
      );
      if (gone || !value) this.jar.delete(name);
      else this.jar.set(name, value);
    }
  }
  headers(extra: Record<string, string> = {}) {
    return {
      cookie: this.header(),
      "x-forwarded-for": this.ip,
      "user-agent": "Vitest",
      ...extra,
    };
  }
  hasSession() {
    return [...this.jar.keys()].some((k) => k.includes("session-token"));
  }
  clone() {
    const b = new Browser();
    b.jar = new Map(this.jar);
    b.ip = this.ip;
    return b;
  }
}

async function csrf(b: Browser): Promise<string> {
  const res = await GET(
    new NextRequest(`${BASE}/csrf`, { headers: b.headers() }),
  );
  b.store(res);
  return ((await res.json()) as { csrfToken: string }).csrfToken;
}

async function start(
  b: Browser,
  provider: "google" | "microsoft",
  next?: string,
) {
  const res = await iniciar(
    new NextRequest(`${ORIGIN}/api/auth/social/iniciar`, {
      method: "POST",
      headers: b.headers({
        "content-type": "application/json",
        origin: ORIGIN,
        "sec-fetch-site": "same-origin",
      }),
      body: JSON.stringify({ provider, ...(next ? { next } : {}) }),
    }),
  );
  b.store(res);
  return res;
}

async function signinAt(b: Browser, authjsId: string) {
  const token = await csrf(b);
  const res = await POST(
    new NextRequest(`${BASE}/signin/${authjsId}`, {
      method: "POST",
      headers: b.headers({
        "content-type": "application/x-www-form-urlencoded",
      }),
      body: new URLSearchParams({
        csrfToken: token,
        callbackUrl: `${ORIGIN}/login/social`,
      }),
    }),
  );
  b.store(res);
  expect(res.status).toBe(302);
  return new URL(res.headers.get("location")!);
}

function approve(authorize: URL, claims: ClaimsFn, key = idpKey.privateKey) {
  const code = randomUUID();
  codes.set(code, {
    challenge: authorize.searchParams.get("code_challenge"),
    nonce: authorize.searchParams.get("nonce"),
    claims,
    key,
  });
  return code;
}

async function callback(
  b: Browser,
  authjsId: string,
  params: Record<string, string>,
) {
  const res = await GET(
    new NextRequest(
      `${BASE}/callback/${authjsId}?${new URLSearchParams(params)}`,
      { headers: b.headers() },
    ),
  );
  b.store(res);
  return res.headers.get("location") ?? "";
}

/** Botão → iniciar → Auth.js → provedor → callback. Devolve o destino. */
async function socialFlow(
  provider: "google" | "microsoft",
  claims: ClaimsFn,
  opts: {
    browser?: Browser;
    skipStart?: boolean;
    key?: typeof idpKey.privateKey;
    tamperState?: boolean;
    next?: string;
  } = {},
) {
  const b = opts.browser ?? new Browser();
  if (!opts.skipStart)
    expect((await start(b, provider, opts.next)).status).toBe(200);
  const authjsId = provider === "google" ? "google" : "microsoft-entra-id";
  const authorize = await signinAt(b, authjsId);
  const code = approve(authorize, claims, opts.key);
  const state = authorize.searchParams.get("state")!;
  const location = await callback(b, authjsId, {
    code,
    state: opts.tamperState ? `${state}x` : state,
  });
  return { browser: b, location: new URL(location, ORIGIN) };
}

async function consume(b: Browser, fields: Record<string, string> = {}) {
  const token = await csrf(b);
  const res = await POST(
    new NextRequest(`${BASE}/callback/social-ticket`, {
      method: "POST",
      headers: b.headers({
        "content-type": "application/x-www-form-urlencoded",
      }),
      body: new URLSearchParams({ csrfToken: token, ...fields }),
    }),
  );
  b.store(res);
  return res;
}

async function session(b: Browser) {
  const res = await GET(
    new NextRequest(`${BASE}/session`, { headers: b.headers() }),
  );
  return (await res.json()) as { user?: Record<string, unknown> } | null;
}

const pathOf = (u: URL) => `${u.pathname}${u.search}`;

// ------------------------------------------------------------- dados ------
const userIds: string[] = [];
const tenantIds: string[] = [];
let clientTenantId = "";

async function makeUser(opts: {
  tag: string;
  tenant?: "client" | "agency" | "inactive" | "none";
  identity?: { provider: "google" | "microsoft"; subject: string };
  data?: Record<string, unknown>;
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
    where: { userId: { in: userIds } },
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
});
