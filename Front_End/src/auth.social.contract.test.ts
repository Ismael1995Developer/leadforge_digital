/**
 * Feature-076.1 — spike de compatibilidade do Auth.js instalado com Google e
 * Microsoft (contas pessoais e corporativas).
 *
 * VALIDAÇÃO SIMULADA: roda o fluxo inteiro do `@auth/core` (csrf → signin →
 * callback → `signIn`, com a conferência da assinatura do id_token pelas
 * chaves públicas) contra provedores falsos servidos por um `fetch` trocado. Nenhuma
 * chamada sai da máquina, e nenhuma conta real do Google ou da Microsoft é
 * usada. O login real com contas de desenvolvimento fica para antes de ligar
 * as flags (076.9).
 */
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";

import { Auth } from "@auth/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { socialIdentityFromClaims } from "@backend/lib/auth/social/claims";
import {
  GOOGLE_JWKS_URL,
  clearRemoteJwksCache,
  microsoftJwksUrl,
} from "@backend/lib/auth/social/id-token";
import {
  MICROSOFT_COMMON_ISSUER,
  SOCIAL_CHECKS,
  buildSocialProviders,
  socialIdentityFromAccount,
} from "./auth.social";

const ORIGIN = "http://localhost:3000";
const BASE = `${ORIGIN}/api/auth`;
const GOOGLE_ID = "google-client-exemplo";
const MS_ID = "ms-client-exemplo";
const CONSUMER_TID = "9188040d-6c67-4c5b-b112-36a304b66dad";
const WORK_TID = "11111111-2222-4333-8444-555555555555";
const OTHER_TID = "66666666-7777-4888-9999-aaaaaaaaaaaa";
const MS = "https://login.microsoftonline.com";

const ENV = {
  SOCIAL_LOGIN_GOOGLE_ENABLED: "true",
  AUTH_GOOGLE_ID: GOOGLE_ID,
  AUTH_GOOGLE_SECRET: "google-secret-exemplo",
  SOCIAL_LOGIN_MICROSOFT_ENABLED: "true",
  AUTH_MICROSOFT_ENTRA_ID_ID: MS_ID,
  AUTH_MICROSOFT_ENTRA_ID_SECRET: "ms-secret-exemplo",
};

// ---------------------------------------------------------------- JWT ------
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

function signJwt(
  claims: Record<string, unknown>,
  key = idpKey.privateKey,
): string {
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "k1" }));
  const body = b64u(JSON.stringify(claims));
  const sig = sign("sha256", Buffer.from(`${head}.${body}`), key);
  return `${head}.${body}.${b64u(sig)}`;
}

// ------------------------------------------------------- provedor falso ----
type ClaimsFn = (ctx: { nonce: string | null }) => Record<string, unknown>;
interface IssuedCode {
  challenge: string | null;
  nonce: string | null;
  claims: ClaimsFn;
  signingKey: typeof idpKey.privateKey;
}

const codes = new Map<string, IssuedCode>();
let requests: string[] = [];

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

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function fakeFetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(
    typeof input === "string" || input instanceof URL ? input : input.url,
  );
  requests.push(`${init?.method ?? "GET"} ${url.origin}${url.pathname}`);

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
  // Chaves públicas nas URLs reais (Google fixa; Microsoft por tenant).
  if (
    url.href === GOOGLE_JWKS_URL ||
    /^\/[^/]+\/discovery\/v2\.0\/keys$/.test(url.pathname)
  ) {
    return json(publicJwks);
  }
  // Discovery da Microsoft: `common` traz o emissor-modelo `{tenantid}`; o de
  // um tenant traz o emissor do tenant (formato do documento público).
  const msDiscovery =
    /^\/([^/]+)\/v2\.0\/\.well-known\/openid-configuration$/.exec(url.pathname);
  if (url.origin === MS && msDiscovery) {
    const tenant = msDiscovery[1]!;
    const issuer =
      tenant === "common" ? `${MS}/{tenantid}/v2.0` : `${MS}/${tenant}/v2.0`;
    return json(
      discovery(
        issuer,
        `${MS}/${tenant}/oauth2/v2.0`,
        microsoftJwksUrl(tenant),
      ),
    );
  }
  if (url.pathname.endsWith("/token") && init?.method === "POST") {
    return tokenEndpoint(new URLSearchParams(String(init.body)));
  }
  return new Response("not found", { status: 404 });
}

function tokenEndpoint(body: URLSearchParams): Response {
  const issued = codes.get(body.get("code") ?? "");
  if (!issued) return json({ error: "invalid_grant" }, 400);
  codes.delete(body.get("code")!);
  const verifier = body.get("code_verifier");
  const proof = verifier
    ? createHash("sha256").update(verifier).digest("base64url")
    : null;
  if (!issued.challenge || proof !== issued.challenge) {
    return json({ error: "invalid_grant", error_description: "pkce" }, 400);
  }
  return json({
    access_token: "access-token-exemplo",
    token_type: "Bearer",
    expires_in: 3600,
    id_token: signJwt(
      issued.claims({ nonce: issued.nonce }),
      issued.signingKey,
    ),
  });
}

/** O "usuário" aprova no provedor: devolve o code do redirecionamento. */
function approve(
  authorizeUrl: URL,
  claims: ClaimsFn,
  signingKey = idpKey.privateKey,
): string {
  const code = randomUUID();
  codes.set(code, {
    challenge: authorizeUrl.searchParams.get("code_challenge"),
    nonce: authorizeUrl.searchParams.get("nonce"),
    claims,
    signingKey,
  });
  return code;
}

// ---------------------------------------------------------- navegador ------
class Browser {
  jar = new Map<string, string>();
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
}

const now = () => Math.floor(Date.now() / 1000);
const signInCalls: Array<{
  provider: string;
  profile: Record<string, unknown>;
}> = [];
const loggedErrors: string[] = [];
/** Resultado da conferência da assinatura feita no `signIn`. */
const verified: Awaited<ReturnType<typeof socialIdentityFromAccount>>[] = [];
/** `guard`: o `signIn` confere a assinatura (como a 076.4 fará). `raw`: só o
 * Auth.js, para documentar o que ele confere sozinho. */
let signInMode: "guard" | "raw" = "guard";

const config = () => ({
  providers: buildSocialProviders(ENV),
  secret: "a".repeat(40),
  trustHost: true,
  basePath: "/api/auth",
  session: { strategy: "jwt" as const },
  logger: {
    // O motivo real da recusa vem em `cause.err` (CallbackRouteError).
    error: (e: Error) => {
      const inner = (e.cause as { err?: Error } | undefined)?.err;
      loggedErrors.push(`${e.name}: ${inner?.message ?? e.message}`);
    },
    warn: () => undefined,
    debug: () => undefined,
  },
  callbacks: {
    // Princípio da 076: o OAuth nunca abre sessão. O callback devolve um
    // redirect e o Auth.js para antes de criar o JWT.
    signIn: async ({
      account,
      profile,
    }: {
      account?: { provider: string; id_token?: string } | null;
      profile?: Record<string, unknown>;
    }) => {
      signInCalls.push({ provider: account!.provider, profile: profile! });
      if (signInMode === "raw") return "/login/social?etapa=ticket";
      const result = await socialIdentityFromAccount(account, ENV);
      verified.push(result);
      return result.ok
        ? "/login/social?etapa=ticket"
        : "/login?social=indisponivel";
    },
  },
});

async function startSignIn(browser: Browser, providerId: string) {
  const csrf = await Auth(new Request(`${BASE}/csrf`), config());
  browser.store(csrf);
  const { csrfToken } = (await csrf.json()) as { csrfToken: string };
  const res = await Auth(
    new Request(`${BASE}/signin/${providerId}`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        cookie: browser.header(),
      },
      body: new URLSearchParams({
        csrfToken,
        callbackUrl: `${ORIGIN}/dashboard`,
      }),
    }),
    config(),
  );
  browser.store(res);
  expect(res.status).toBe(302);
  return new URL(res.headers.get("location")!);
}

async function callback(
  browser: Browser,
  providerId: string,
  params: Record<string, string>,
) {
  const res = await Auth(
    new Request(
      `${BASE}/callback/${providerId}?${new URLSearchParams(params)}`,
      { headers: { cookie: browser.header() } },
    ),
    config(),
  );
  browser.store(res);
  return res;
}

function sessionCookieSet(browser: Browser) {
  return [...browser.jar.keys()].some((k) => k.includes("session-token"));
}

async function fullFlow(
  providerId: string,
  claims: ClaimsFn,
  opts: {
    tamperState?: boolean;
    dropCookie?: RegExp;
    signingKey?: typeof idpKey.privateKey;
  } = {},
) {
  const browser = new Browser();
  const authorize = await startSignIn(browser, providerId);
  const code = approve(authorize, claims, opts.signingKey);
  if (opts.dropCookie) {
    for (const k of [...browser.jar.keys()]) {
      if (opts.dropCookie.test(k)) browser.jar.delete(k);
    }
  }
  const state = authorize.searchParams.get("state")!;
  const res = await callback(browser, providerId, {
    code,
    state: opts.tamperState ? `${state}x` : state,
  });
  return {
    browser,
    authorize,
    res,
    location: res.headers.get("location") ?? "",
  };
}

const googleClaims =
  (over: Record<string, unknown> = {}): ClaimsFn =>
  ({ nonce }) => ({
    iss: "https://accounts.google.com",
    aud: GOOGLE_ID,
    azp: GOOGLE_ID,
    sub: "109876543210987654321",
    email: "pessoa.exemplo@gmail.com",
    email_verified: true,
    name: "Pessoa Exemplo",
    iat: now(),
    exp: now() + 600,
    nonce,
    ...over,
  });

const msClaims =
  (tid: string, over: Record<string, unknown> = {}): ClaimsFn =>
  ({ nonce }) => ({
    iss: `${MS}/${tid}/v2.0`,
    aud: MS_ID,
    tid,
    sub: "AAAAAAAAAAAAAAAAAAAAAExemploSubjectEstavel076",
    oid: "00000000-0000-0000-0000-00000000f076",
    email: "pessoa@exemplo.com.br",
    name: "Pessoa Exemplo",
    iat: now(),
    exp: now() + 600,
    nonce,
    ...over,
  });

beforeEach(() => {
  codes.clear();
  requests = [];
  signInCalls.length = 0;
  loggedErrors.length = 0;
  verified.length = 0;
  signInMode = "guard";
  clearRemoteJwksCache();
  vi.stubGlobal("fetch", fakeFetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// ===================================================================== ----
describe("076.1 — configuração dos provedores", () => {
  it("desligados por padrão: sem env, nenhum provedor", () => {
    expect(buildSocialProviders({})).toEqual([]);
  });

  it("checks declarados: pkce, state e nonce", () => {
    expect(SOCIAL_CHECKS).toEqual(["pkce", "state", "nonce"]);
  });
});

describe.each([
  ["google", "openid email profile", "https://oauth2.googleapis.com/authorize"],
  [
    "microsoft-entra-id",
    "openid profile email",
    `${MS}/common/oauth2/v2.0/authorize`,
  ],
])("076.1 — pedido de autorização (%s)", (providerId, scope, endpoint) => {
  it("leva state, nonce, PKCE S256, escopo mínimo e redirect exato", async () => {
    const url = await startSignIn(new Browser(), providerId);
    expect(`${url.origin}${url.pathname}`).toBe(endpoint);
    const p = url.searchParams;
    expect(p.get("response_type")).toBe("code");
    expect(p.get("scope")).toBe(scope);
    expect(p.get("scope")).not.toMatch(/User\.Read|offline_access/);
    expect(p.get("prompt")).toBe("select_account");
    expect(p.get("code_challenge_method")).toBe("S256");
    expect(p.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.get("state")).toBeTruthy();
    expect(p.get("nonce")).toBeTruthy();
    expect(p.get("redirect_uri")).toBe(`${BASE}/callback/${providerId}`);
  });
});

describe("076.1 — Google (simulado)", () => {
  it("fluxo válido chega ao signIn com o perfil conferido e não abre sessão", async () => {
    const { browser, res, location } = await fullFlow("google", googleClaims());
    expect(res.status).toBe(302);
    expect(new URL(location, ORIGIN).pathname).toBe("/login/social");
    expect(sessionCookieSet(browser)).toBe(false);
    expect(signInCalls).toHaveLength(1);

    expect(requests).toContain(`GET ${GOOGLE_JWKS_URL}`);
    expect(verified[0]).toMatchObject({
      ok: true,
      identity: {
        issuer: "https://accounts.google.com",
        subject: "109876543210987654321",
        emailOwnershipProven: true,
      },
    });
    // O perfil do Auth.js bate com os claims verificados.
    const r = socialIdentityFromClaims(
      "google",
      signInCalls[0]!.profile,
      GOOGLE_ID,
    );
    expect(r).toEqual(verified[0]);
  });

  it.each([
    ["e-mail externo cadastrado no Google", { email: "pessoa@yahoo.com.br" }],
    ["Gmail com email_verified falso", { email_verified: false }],
  ])("%s: entra, mas exige verificação do e-mail", async (_l, over) => {
    const { location } = await fullFlow("google", googleClaims(over));
    expect(new URL(location, ORIGIN).pathname).toBe("/login/social");
    expect(verified[0]!.ok && verified[0]!.identity.emailOwnershipProven).toBe(
      false,
    );
  });

  it("Workspace (hd): entra, mas o e-mail não fica comprovado", async () => {
    await fullFlow("google", googleClaims({ hd: "escritorio.example" }));
    expect(verified[0]!.ok && verified[0]!.identity.emailOwnershipProven).toBe(
      false,
    );
  });

  it.each([
    ["state adulterado", { tamperState: true }, /"state" response parameter/],
    [
      "sem o cookie de state (outro navegador)",
      { dropCookie: /state/ },
      /state value could not be parsed/,
    ],
    [
      "sem o cookie de PKCE",
      { dropCookie: /pkce/ },
      /pkceCodeVerifier value could not be parsed/,
    ],
    [
      "sem o cookie de nonce",
      { dropCookie: /nonce/ },
      /nonce value could not be parsed/,
    ],
  ] as const)("recusa: %s", async (_label, opts, reason) => {
    const { browser, location } = await fullFlow(
      "google",
      googleClaims(),
      opts,
    );
    expect(location).toMatch(/error=/);
    expect(loggedErrors.join("\n")).toMatch(reason);
    expect(signInCalls).toHaveLength(0);
    expect(sessionCookieSet(browser)).toBe(false);
  });

  it.each([
    [
      "nonce de outra sessão",
      { nonce: "nonce-de-outro-pedido" },
      /"nonce" claim/,
    ],
    ["emissor falso", { iss: "https://evil.example" }, /"iss" \(issuer\)/],
    [
      "audiência de outro app",
      { aud: "outro-client", azp: "outro-client" },
      /"aud" \(audience\)/,
    ],
    [
      "aud com terceiro sem azp correto",
      { aud: [GOOGLE_ID, "terceiro"], azp: "terceiro" },
      /"azp"/,
    ],
    ["id_token vencido", { exp: now() - 3600, iat: now() - 7200 }, /"exp"/],
    ["sem sub", { sub: undefined }, /"sub" \(subject\) claim missing/],
  ])("recusa: %s", async (_label, over, reason) => {
    const { browser, location } = await fullFlow("google", googleClaims(over));
    expect(location).toMatch(/error=/);
    expect(loggedErrors.join("\n")).toMatch(reason);
    expect(signInCalls).toHaveLength(0);
    expect(sessionCookieSet(browser)).toBe(false);
  });

  it("o code não serve duas vezes (replay)", async () => {
    const browser = new Browser();
    const authorize = await startSignIn(browser, "google");
    const code = approve(authorize, googleClaims());
    const state = authorize.searchParams.get("state")!;
    const cookies = new Map(browser.jar);
    await callback(browser, "google", { code, state });
    browser.jar = cookies;
    const again = await callback(browser, "google", { code, state });
    expect(again.headers.get("location")).toMatch(/error=/);
    expect(loggedErrors.join("\n")).toMatch(/error in the response body/);
    expect(signInCalls).toHaveLength(1);
  });

  it("documenta: sozinho, o Auth.js não confere a assinatura do id_token", async () => {
    // OIDC Core 3.1.3.7 (6): token recebido direto do endpoint por TLS, com
    // autenticação do cliente. O oauth4webapi 3.8.6 segue isso e nem busca o
    // JWKS. Se uma versão nova passar a conferir, este teste avisa.
    signInMode = "raw";
    await fullFlow("google", googleClaims(), {
      signingKey: strangerKey.privateKey,
    });
    expect(signInCalls).toHaveLength(1);
    expect(requests).not.toContain(`GET ${GOOGLE_JWKS_URL}`);
  });

  it("recusa no signIn: id_token assinado por chave estranha", async () => {
    const { browser, location } = await fullFlow("google", googleClaims(), {
      signingKey: strangerKey.privateKey,
    });
    expect(location).toBe(`${ORIGIN}/login?social=indisponivel`);
    expect(verified).toEqual([{ ok: false, reason: "signature" }]);
    expect(requests).toContain(`GET ${GOOGLE_JWKS_URL}`);
    expect(sessionCookieSet(browser)).toBe(false);
  });
});

describe("076.1 — Microsoft `common` (simulado)", () => {
  it.each([
    ["pessoal", CONSUMER_TID, "personal"],
    ["corporativa", WORK_TID, "work"],
  ] as const)(
    "conta %s: discovery do tenant real, iss conferido, sem Graph",
    async (_label, tid, type) => {
      const { browser, location } = await fullFlow(
        "microsoft-entra-id",
        msClaims(tid),
      );
      expect(new URL(location, ORIGIN).pathname).toBe("/login/social");
      expect(sessionCookieSet(browser)).toBe(false);
      expect(requests).toContain(
        `GET ${MS}/${tid}/v2.0/.well-known/openid-configuration`,
      );
      expect(requests.some((r) => r.includes("graph.microsoft.com"))).toBe(
        false,
      );

      expect(requests).toContain(`GET ${microsoftJwksUrl(tid)}`);
      const r = verified[0]!;
      expect(r.ok && r.identity).toMatchObject({
        issuer: `${MS}/${tid}/v2.0`,
        subject: "AAAAAAAAAAAAAAAAAAAAAExemploSubjectEstavel076",
        emailOwnershipProven: false,
        microsoftAccountType: type,
      });
    },
  );

  it("recusa no signIn: id_token assinado por chave estranha", async () => {
    const { browser, location } = await fullFlow(
      "microsoft-entra-id",
      msClaims(WORK_TID),
      { signingKey: strangerKey.privateKey },
    );
    expect(location).toBe(`${ORIGIN}/login?social=indisponivel`);
    expect(verified).toEqual([{ ok: false, reason: "signature" }]);
    expect(sessionCookieSet(browser)).toBe(false);
  });

  it("o emissor configurado é o `common`", () => {
    expect(MICROSOFT_COMMON_ISSUER).toBe(`${MS}/common/v2.0`);
  });

  it.each([
    [
      "iss de um tenant com tid de outro",
      msClaims(WORK_TID, { tid: OTHER_TID }),
      /"iss" \(issuer\)/,
    ],
    [
      "iss com o modelo {tenantid}",
      msClaims(WORK_TID, { iss: `${MS}/{tenantid}/v2.0` }),
      /"iss" \(issuer\)/,
    ],
    [
      "iss common",
      msClaims(WORK_TID, { iss: `${MS}/common/v2.0` }),
      /"iss" \(issuer\)/,
    ],
    [
      "audiência de outro app",
      msClaims(WORK_TID, { aud: "outro-client" }),
      /"aud" \(audience\)/,
    ],
    [
      "nonce de outra sessão",
      msClaims(WORK_TID, { nonce: "outro" }),
      /"nonce" claim/,
    ],
  ])("recusa: %s", async (_label, claims, reason) => {
    const { browser, location } = await fullFlow("microsoft-entra-id", claims);
    expect(location).toMatch(/error=/);
    expect(loggedErrors.join("\n")).toMatch(reason);
    expect(signInCalls).toHaveLength(0);
    expect(sessionCookieSet(browser)).toBe(false);
  });

  it("recusa state adulterado", async () => {
    const { location } = await fullFlow(
      "microsoft-entra-id",
      msClaims(WORK_TID),
      {
        tamperState: true,
      },
    );
    expect(location).toMatch(/error=/);
    expect(loggedErrors.join("\n")).toMatch(/"state" response parameter/);
    expect(signInCalls).toHaveLength(0);
  });
});
