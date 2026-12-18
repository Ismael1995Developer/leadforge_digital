/**
 * Feature-076.1 (revisão) — assinatura do id_token conferida com o `jose`.
 * Chaves geradas no teste; nenhuma chamada de rede (o fetch é trocado).
 */
import {
  SignJWT,
  UnsecuredJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWK,
} from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { GOOGLE_ISSUER, MICROSOFT_CONSUMER_TENANT_ID } from "./claims";
import {
  GOOGLE_JWKS_URL,
  clearRemoteJwksCache,
  microsoftJwksUrl,
  remoteJwks,
  verifiedSocialIdentity,
  type JwksResolver,
} from "./id-token";

const CLIENT = "client-exemplo-076";
const WORK_TID = "11111111-2222-4333-8444-555555555555";
const OTHER_TID = "66666666-7777-4888-9999-aaaaaaaaaaaa";
const MS = "https://login.microsoftonline.com";

type Key = CryptoKey;
let idpPrivate: Key;
let strangerPrivate: Key;
let jwk: JWK;

beforeAll(async () => {
  const idp = await generateKeyPair("RS256");
  const stranger = await generateKeyPair("RS256");
  idpPrivate = idp.privateKey;
  strangerPrivate = stranger.privateKey;
  jwk = {
    ...(await exportJWK(idp.publicKey)),
    kid: "k1",
    alg: "RS256",
    use: "sig",
  };
});

const now = () => Math.floor(Date.now() / 1000);

async function sign(
  claims: Record<string, unknown>,
  opts: { key?: Key; kid?: string } = {},
): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: opts.kid ?? "k1", typ: "JWT" })
    .sign(opts.key ?? idpPrivate);
}

const googleClaims = (over: Record<string, unknown> = {}) => ({
  iss: GOOGLE_ISSUER,
  aud: CLIENT,
  azp: CLIENT,
  sub: "109876543210987654321",
  email: "pessoa.exemplo@gmail.com",
  email_verified: true,
  name: "Pessoa Exemplo",
  iat: now(),
  exp: now() + 600,
  ...over,
});

const msClaims = (tid: string, over: Record<string, unknown> = {}) => ({
  iss: `${MS}/${tid}/v2.0`,
  aud: CLIENT,
  tid,
  sub: "AAAAAAAAAAAAAAAAAAAAAExemploSubjectEstavel076",
  email: "pessoa@exemplo.com.br",
  iat: now(),
  exp: now() + 600,
  ...over,
});

/** Chaves locais, anotando a URL pedida. */
function localKeys() {
  const urls: string[] = [];
  const resolver: JwksResolver = (url) => {
    urls.push(url);
    return createLocalJWKSet({ keys: [jwk] });
  };
  return { urls, resolver };
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearRemoteJwksCache();
});

describe("verifiedSocialIdentity — Google", () => {
  it("assinatura válida: identidade dos claims verificados, chaves do Google", async () => {
    const { urls, resolver } = localKeys();
    const r = await verifiedSocialIdentity(
      "google",
      await sign(googleClaims()),
      CLIENT,
      resolver,
    );
    expect(r).toMatchObject({
      ok: true,
      identity: {
        issuer: GOOGLE_ISSUER,
        subject: "109876543210987654321",
        emailOwnershipProven: true,
      },
    });
    expect(urls).toEqual([GOOGLE_JWKS_URL]);
  });

  it("aceita o emissor sem https e grava o normalizado", async () => {
    const r = await verifiedSocialIdentity(
      "google",
      await sign(googleClaims({ iss: "accounts.google.com" })),
      CLIENT,
      localKeys().resolver,
    );
    expect(r.ok && r.identity.issuer).toBe(GOOGLE_ISSUER);
  });

  it("a regra do Gmail vale sobre os claims verificados", async () => {
    const r = await verifiedSocialIdentity(
      "google",
      await sign(googleClaims({ email: "pessoa@yahoo.com.br" })),
      CLIENT,
      localKeys().resolver,
    );
    expect(r.ok && r.identity.emailOwnershipProven).toBe(false);
  });

  it("recusa: assinado por chave estranha", async () => {
    const r = await verifiedSocialIdentity(
      "google",
      await sign(googleClaims(), { key: strangerPrivate }),
      CLIENT,
      localKeys().resolver,
    );
    expect(r).toEqual({ ok: false, reason: "signature" });
  });

  it("recusa: kid desconhecido", async () => {
    const r = await verifiedSocialIdentity(
      "google",
      await sign(googleClaims(), { kid: "outra" }),
      CLIENT,
      localKeys().resolver,
    );
    expect(r).toEqual({ ok: false, reason: "signature" });
  });

  it("recusa: claims trocados depois da assinatura", async () => {
    const [h, , s] = (await sign(googleClaims())).split(".");
    const forged = Buffer.from(
      JSON.stringify(googleClaims({ sub: "000000000000000000001" })),
    ).toString("base64url");
    const r = await verifiedSocialIdentity(
      "google",
      `${h}.${forged}.${s}`,
      CLIENT,
      localKeys().resolver,
    );
    expect(r).toEqual({ ok: false, reason: "signature" });
  });

  it("recusa: HS256 (algoritmo fora da lista)", async () => {
    const token = await new SignJWT(googleClaims())
      .setProtectedHeader({ alg: "HS256", kid: "k1" })
      .sign(new TextEncoder().encode("segredo-qualquer-com-32-bytes-ok!"));
    const r = await verifiedSocialIdentity(
      "google",
      token,
      CLIENT,
      localKeys().resolver,
    );
    expect(r).toEqual({ ok: false, reason: "signature" });
  });

  it("recusa: alg none (token sem assinatura)", async () => {
    const token = new UnsecuredJWT(googleClaims()).encode();
    const r = await verifiedSocialIdentity(
      "google",
      token,
      CLIENT,
      localKeys().resolver,
    );
    expect(r).toEqual({ ok: false, reason: "signature" });
  });

  it.each([
    ["vencido", { exp: now() - 3600, iat: now() - 7200 }],
    ["audiência de outro app", { aud: "outro-client" }],
    ["emissor falso", { iss: "https://evil.example" }],
    ["sem sub", { sub: undefined }],
    ["sem iat", { iat: undefined }],
  ])("recusa nos claims: %s", async (_l, over) => {
    const r = await verifiedSocialIdentity(
      "google",
      await sign(googleClaims(over)),
      CLIENT,
      localKeys().resolver,
    );
    expect(r).toEqual({ ok: false, reason: "claims" });
  });

  it("recusa: aud com terceiro e azp errado (segunda barreira)", async () => {
    const r = await verifiedSocialIdentity(
      "google",
      await sign(googleClaims({ aud: [CLIENT, "terceiro"], azp: "terceiro" })),
      CLIENT,
      localKeys().resolver,
    );
    expect(r).toEqual({ ok: false, reason: "audience" });
  });

  it.each([
    ["texto que não é JWT", "abc"],
    ["vazio", ""],
    ["ausente", undefined],
  ])("recusa malformado: %s", async (_l, token) => {
    const { urls, resolver } = localKeys();
    const r = await verifiedSocialIdentity("google", token, CLIENT, resolver);
    expect(r).toEqual({ ok: false, reason: "malformed" });
    expect(urls).toEqual([]);
  });

  it("recusa client id vazio", async () => {
    const r = await verifiedSocialIdentity(
      "google",
      await sign(googleClaims()),
      "",
      localKeys().resolver,
    );
    expect(r).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("verifiedSocialIdentity — Microsoft", () => {
  it.each([
    ["pessoal", MICROSOFT_CONSUMER_TENANT_ID, "personal"],
    ["corporativa", WORK_TID, "work"],
  ] as const)(
    "conta %s: chaves do tenant do token, e-mail nunca comprovado",
    async (_l, tid, type) => {
      const { urls, resolver } = localKeys();
      const r = await verifiedSocialIdentity(
        "microsoft",
        await sign(msClaims(tid, { email_verified: true })),
        CLIENT,
        resolver,
      );
      expect(r).toMatchObject({
        ok: true,
        identity: {
          issuer: `${MS}/${tid}/v2.0`,
          emailOwnershipProven: false,
          microsoftAccountType: type,
        },
      });
      expect(urls).toEqual([microsoftJwksUrl(tid)]);
    },
  );

  it.each([
    [
      "tid diferente do emissor",
      msClaims(WORK_TID, { tid: OTHER_TID }),
      "tenant",
    ],
    [
      "emissor-modelo {tenantid}",
      msClaims(WORK_TID, { iss: `${MS}/{tenantid}/v2.0` }),
      "issuer",
    ],
    [
      "emissor common",
      msClaims(WORK_TID, { iss: `${MS}/common/v2.0` }),
      "issuer",
    ],
    [
      "emissor de outro host",
      msClaims(WORK_TID, { iss: `https://evil.example/${WORK_TID}/v2.0` }),
      "issuer",
    ],
  ] as const)("recusa sem buscar chave: %s", async (_l, claims, reason) => {
    const { urls, resolver } = localKeys();
    const r = await verifiedSocialIdentity(
      "microsoft",
      await sign(claims),
      CLIENT,
      resolver,
    );
    expect(r).toEqual({ ok: false, reason });
    expect(urls).toEqual([]);
  });

  it("recusa: chave estranha", async () => {
    const r = await verifiedSocialIdentity(
      "microsoft",
      await sign(msClaims(WORK_TID), { key: strangerPrivate }),
      CLIENT,
      localKeys().resolver,
    );
    expect(r).toEqual({ ok: false, reason: "signature" });
  });

  it("recusa: token do Google apresentado como Microsoft", async () => {
    const r = await verifiedSocialIdentity(
      "microsoft",
      await sign(googleClaims()),
      CLIENT,
      localKeys().resolver,
    );
    expect(r).toEqual({ ok: false, reason: "issuer" });
  });
});

describe("chaves remotas (fetch simulado)", () => {
  it("busca a URL fixa do provedor e confere", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      seen.push(String(input instanceof Request ? input.url : input));
      return new Response(JSON.stringify({ keys: [jwk] }), {
        headers: { "content-type": "application/json" },
      });
    });
    const r = await verifiedSocialIdentity(
      "microsoft",
      await sign(msClaims(WORK_TID)),
      CLIENT,
      remoteJwks,
    );
    expect(r.ok).toBe(true);
    expect(seen).toEqual([microsoftJwksUrl(WORK_TID)]);
  });

  it("erro HTTP do provedor recusa como indisponível", async () => {
    vi.stubGlobal("fetch", async () => new Response("x", { status: 503 }));
    const r = await verifiedSocialIdentity(
      "google",
      await sign(googleClaims()),
      CLIENT,
      remoteJwks,
    );
    expect(r).toEqual({ ok: false, reason: "unavailable" });
  });

  it("falha de rede recusa como indisponível", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    const r = await verifiedSocialIdentity(
      "google",
      await sign(googleClaims()),
      CLIENT,
      remoteJwks,
    );
    expect(r).toEqual({ ok: false, reason: "unavailable" });
  });

  it("JWKS sem a chave do token recusa como assinatura", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(JSON.stringify({ keys: [{ ...jwk, kid: "outra" }] }), {
          headers: { "content-type": "application/json" },
        }),
    );
    const r = await verifiedSocialIdentity(
      "google",
      await sign(googleClaims()),
      CLIENT,
      remoteJwks,
    );
    expect(r).toEqual({ ok: false, reason: "signature" });
  });
});
