import { describe, expect, it } from "vitest";

import {
  SOCIAL_NOTICE_TEXT,
  readCookieHeader,
  serializeSocialCookie,
  socialCookieName,
  socialNotice,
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
