import { describe, expect, it } from "vitest";

import {
  LEGISPRO_ENTRY_PATH,
  SOCIAL_NOTICE_LEGISPRO_TEXT,
  SOCIAL_NOTICE_TEXT,
  SOCIAL_REDIRECT,
  readCookieHeader,
  serializeSocialCookie,
  socialCookieName,
  socialNotice,
  socialNoticeRedirect,
} from "./cookies";

const HTTP = { AUTH_URL: "http://localhost:3000" };
const HTTPS = { AUTH_URL: "https://painel.exemplo.com.br" };

describe("076.4 cookies do login social", () => {
  it("em HTTPS: prefixo __Host-, Secure, HttpOnly, SameSite=Lax, Path=/ e sem Domain", () => {
    const name = socialCookieName("lf_social_ticket", HTTPS);
    expect(name).toBe("__Host-lf_social_ticket");
    const header = serializeSocialCookie(name, "v", 300, HTTPS);
    expect(header).toBe(
      "__Host-lf_social_ticket=v; Path=/; HttpOnly; SameSite=Lax; Max-Age=300; Secure",
    );
    expect(header).not.toMatch(/domain/i);
  });

  it("em HTTP local: sem prefixo nem Secure (o login local continua)", () => {
    expect(socialCookieName("lf_social_bind", HTTP)).toBe("lf_social_bind");
    expect(serializeSocialCookie("lf_social_bind", "v", 60, HTTP)).not.toMatch(
      /Secure/,
    );
  });

  it("apagar: valor vazio, Max-Age=0 e data no passado", () => {
    expect(serializeSocialCookie("x", "segredo", 0, HTTP)).toBe(
      "x=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    );
  });

  it("lê o cookie certo e ignora codificação quebrada", () => {
    expect(
      readCookieHeader("a=1; lf_social_bind=abc; b=2", "lf_social_bind"),
    ).toBe("abc");
    expect(
      readCookieHeader("lf_social_bind=%E0%A4%A", "lf_social_bind"),
    ).toBeUndefined();
    expect(readCookieHeader(null, "x")).toBeUndefined();
  });

  it("aviso do /login só em lista fechada", () => {
    expect(socialNotice("sem-conta")).toBe("sem-conta");
    expect(socialNotice(["expirado", "x"])).toBe("expirado");
    for (const v of ["<script>", "toString", "__proto__", "", undefined]) {
      expect(socialNotice(v)).toBeNull();
    }
    expect(Object.keys(SOCIAL_NOTICE_TEXT).sort()).toEqual([
      "conta-existente",
      "expirado",
      "indisponivel",
      "sem-conta",
    ]);
  });
});

describe("Bug-047 aviso do callback a caminho do LegisPro", () => {
  const notices = [
    SOCIAL_REDIRECT.existingAccount,
    SOCIAL_REDIRECT.noAccount,
    SOCIAL_REDIRECT.unavailable,
    SOCIAL_REDIRECT.expired,
  ];

  it("cookie com o caminho exato da ponte: o aviso mantém next=/api/saas/legispro/entrar", () => {
    for (const notice of notices) {
      const url = new URL(
        socialNoticeRedirect(notice, LEGISPRO_ENTRY_PATH),
        "http://localhost:3000",
      );
      expect(url.pathname).toBe("/login");
      expect(url.searchParams.get("social")).toBe(
        new URL(notice, "http://localhost:3000").searchParams.get("social"),
      );
      expect(url.searchParams.get("next")).toBe("/api/saas/legispro/entrar");
      expect([...url.searchParams.keys()]).toEqual(["social", "next"]);
    }
  });

  it("sem cookie, outro destino ou valor adulterado: o aviso de sempre, sem next", () => {
    for (const cookie of [
      undefined,
      null,
      "",
      "/conta/assinatura",
      "/flow",
      `${LEGISPRO_ENTRY_PATH}?x=1`,
      `${LEGISPRO_ENTRY_PATH}/`,
      `${LEGISPRO_ENTRY_PATH}&next=//evil.example`,
      "//evil.example/api/saas/legispro/entrar",
      "https://evil.example/api/saas/legispro/entrar",
      "/API/SAAS/LEGISPRO/ENTRAR",
    ]) {
      expect(
        socialNoticeRedirect(SOCIAL_REDIRECT.existingAccount, cookie),
      ).toBe("/login?social=conta-existente");
    }
  });

  it("os textos a caminho do LegisPro dizem como seguir e não revelam mais que o aviso de sempre", () => {
    expect(Object.keys(SOCIAL_NOTICE_LEGISPRO_TEXT).sort()).toEqual(
      Object.keys(SOCIAL_NOTICE_TEXT).sort(),
    );
    for (const text of Object.values(SOCIAL_NOTICE_LEGISPRO_TEXT)) {
      expect(text).toMatch(/e-mail e senha para continuar no LegisPro/);
    }
    expect(SOCIAL_NOTICE_LEGISPRO_TEXT["conta-existente"]).toMatch(
      /Já existe uma conta com este e-mail/,
    );
    expect(SOCIAL_NOTICE_LEGISPRO_TEXT["conta-existente"]).toMatch(
      /Métodos de acesso/,
    );
    // Quem não comprovou o e-mail nunca ouve que a conta existe.
    for (const notice of ["sem-conta", "indisponivel", "expirado"] as const) {
      expect(SOCIAL_NOTICE_LEGISPRO_TEXT[notice]).not.toMatch(/Já existe/);
    }
  });
});
