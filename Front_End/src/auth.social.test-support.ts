/**
 * Apoio dos testes de integração do login e do cadastro social (Feature-076.4
 * e 076.5): provedor OIDC FALSO (Google e Microsoft servidos por um `fetch`
 * trocado), navegador com pote de cookies e o caminho botão → iniciar →
 * Auth.js → provedor → callback, pelo handler real do Auth.js.
 *
 * VALIDAÇÃO SIMULADA: nenhuma chamada sai da máquina e nenhuma conta real é
 * usada. Quem importa precisa definir antes (em `vi.hoisted`) AUTH_URL,
 * AUTH_SECRET e as variáveis dos provedores, e trocar o `fetch` global por
 * `fakeFetch` em cada teste.
 */

import {
  createHash,
  generateKeyPairSync,
  randomInt,
  randomUUID,
  sign,
} from "node:crypto";

import { NextRequest } from "next/server";
import { expect } from "vitest";

import {
  GOOGLE_JWKS_URL,
  microsoftJwksUrl,
} from "@backend/lib/auth/social/id-token";
import { GET, POST } from "./app/api/auth/[...nextauth]/route";
import { POST as iniciar } from "./app/api/auth/social/iniciar/route";

export const ORIGIN = process.env.AUTH_URL ?? "http://localhost:3000";
export const BASE = `${ORIGIN}/api/auth`;
export const MS = "https://login.microsoftonline.com";
export const WORK_TID = "11111111-2222-4333-8444-555555555555";

// ------------------------------------------------------ provedor falso ----
export const idpKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
export const strangerKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
export const publicJwks = {
  keys: [
    {
      ...idpKey.publicKey.export({ format: "jwk" }),
      kid: "k1",
      alg: "RS256",
      use: "sig",
    },
  ],
};
export const b64u = (v: Buffer | string) =>
  Buffer.from(v).toString("base64url");
export function signJwt(
  claims: Record<string, unknown>,
  key = idpKey.privateKey,
) {
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "k1" }));
  const body = b64u(JSON.stringify(claims));
  return `${head}.${body}.${b64u(sign("sha256", Buffer.from(`${head}.${body}`), key))}`;
}

export type ClaimsFn = (ctx: {
  nonce: string | null;
}) => Record<string, unknown>;
export const codes = new Map<
  string,
  {
    challenge: string | null;
    nonce: string | null;
    claims: ClaimsFn;
    key: typeof idpKey.privateKey;
  }
>();
/** Tokens que o provedor falso entregou: nenhum pode aparecer no banco. */
export const issuedTokens: string[] = [];

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

export function discovery(issuer: string, base: string, jwksUri: string) {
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

export async function fakeFetch(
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

export const now = () => Math.floor(Date.now() / 1000);
export const googleClaims =
  (sub: string, over: Record<string, unknown> = {}): ClaimsFn =>
  ({ nonce }) => ({
    iss: "https://accounts.google.com",
    aud: process.env.AUTH_GOOGLE_ID,
    azp: process.env.AUTH_GOOGLE_ID,
    sub,
    email: `${sub}@gmail.com`,
    email_verified: true,
    name: "Pessoa Exemplo",
    iat: now(),
    exp: now() + 600,
    nonce,
    ...over,
  });
export const msClaims =
  (sub: string, over: Record<string, unknown> = {}): ClaimsFn =>
  ({ nonce }) => ({
    iss: `${MS}/${WORK_TID}/v2.0`,
    aud: process.env.AUTH_MICROSOFT_ENTRA_ID_ID,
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
export const usedIps = new Set<string>();
export function randomIp(): string {
  const ip = `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;
  usedIps.add(ip);
  return ip;
}
export class Browser {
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

export async function csrf(b: Browser): Promise<string> {
  const res = await GET(
    new NextRequest(`${BASE}/csrf`, { headers: b.headers() }),
  );
  b.store(res);
  return ((await res.json()) as { csrfToken: string }).csrfToken;
}

export async function start(
  b: Browser,
  provider: "google" | "microsoft",
  next?: string,
  /** Feature-076.5: começo pelo cadastro (contexto assinado). */
  cadastro?: Record<string, unknown>,
) {
  const res = await iniciar(
    new NextRequest(`${ORIGIN}/api/auth/social/iniciar`, {
      method: "POST",
      headers: b.headers({
        "content-type": "application/json",
        origin: ORIGIN,
        "sec-fetch-site": "same-origin",
      }),
      body: JSON.stringify({
        provider,
        ...(next ? { next } : {}),
        ...(cadastro ? { cadastro } : {}),
      }),
    }),
  );
  b.store(res);
  return res;
}

export async function signinAt(b: Browser, authjsId: string) {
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

export function approve(
  authorize: URL,
  claims: ClaimsFn,
  key = idpKey.privateKey,
) {
  const code = randomUUID();
  codes.set(code, {
    challenge: authorize.searchParams.get("code_challenge"),
    nonce: authorize.searchParams.get("nonce"),
    claims,
    key,
  });
  return code;
}

export async function callback(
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
export async function socialFlow(
  provider: "google" | "microsoft",
  claims: ClaimsFn,
  opts: {
    browser?: Browser;
    skipStart?: boolean;
    key?: typeof idpKey.privateKey;
    tamperState?: boolean;
    next?: string;
    cadastro?: Record<string, unknown>;
  } = {},
) {
  const b = opts.browser ?? new Browser();
  if (!opts.skipStart)
    expect((await start(b, provider, opts.next, opts.cadastro)).status).toBe(
      200,
    );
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

export async function consume(b: Browser, fields: Record<string, string> = {}) {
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

export async function session(b: Browser) {
  const res = await GET(
    new NextRequest(`${BASE}/session`, { headers: b.headers() }),
  );
  return (await res.json()) as { user?: Record<string, unknown> } | null;
}

export const pathOf = (u: URL) => `${u.pathname}${u.search}`;
