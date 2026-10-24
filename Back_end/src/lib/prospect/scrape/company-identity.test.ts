import { describe, expect, it } from "vitest";
import {
  canonicalPhoneDigits,
  googleMapsPlaceId,
  isSharedHost,
  normalizeDomain,
} from "./company-identity";

describe("normalizeDomain", () => {
  it("devolve o host do site próprio, sem protocolo nem www", () => {
    expect(normalizeDomain("https://www.Loja-Exemplo.com.br/contato")).toBe(
      "loja-exemplo.com.br",
    );
    expect(normalizeDomain("loja-exemplo.com.br")).toBe("loja-exemplo.com.br");
  });

  it("host compartilhado não identifica a empresa — vira null", () => {
    for (const site of [
      "https://www.instagram.com/petshop_alfa",
      "https://m.facebook.com/salao.beta",
      "https://api.whatsapp.com/send?phone=5584999999999",
      "https://wa.me/5584999999999",
      "https://linktr.ee/autoescola",
      "https://g.page/r/abc123",
      "https://sites.google.com/view/clinica",
      "https://www.doctoralia.com.br/clinica-x",
    ]) {
      expect(normalizeDomain(site), site).toBeNull();
    }
  });

  it("subdomínio exclusivo da empresa em plataforma continua valendo", () => {
    expect(normalizeDomain("https://loja.wixsite.com/inicio")).toBe(
      "loja.wixsite.com",
    );
  });

  it("vazio ou inválido vira null", () => {
    expect(normalizeDomain(null)).toBeNull();
    expect(normalizeDomain("   ")).toBeNull();
    expect(normalizeDomain("http://")).toBeNull();
  });
});

describe("isSharedHost", () => {
  it("não confunde domínio que só termina com o mesmo texto", () => {
    expect(isSharedHost("meuinstagram.com")).toBe(false);
    expect(isSharedHost("x.com.br")).toBe(false);
    expect(isSharedHost("x.com")).toBe(true);
  });
});

describe("googleMapsPlaceId", () => {
  it("aceita só o feature id do Maps", () => {
    expect(googleMapsPlaceId("0x951ea2d3c0f1b0a5:0x8f6b1e2c3d4a5b6c")).toBe(
      "0x951ea2d3c0f1b0a5:0x8f6b1e2c3d4a5b6c",
    );
  });

  it("URL inteira (fallback do scraper) não é estável — vira null", () => {
    expect(
      googleMapsPlaceId("https://www.google.com/maps/place/Loja/@-29.1,-51.1"),
    ).toBeNull();
    expect(googleMapsPlaceId(null)).toBeNull();
  });
});

describe("canonicalPhoneDigits", () => {
  it("normaliza máscara e DDI 55 para o mesmo valor", () => {
    expect(canonicalPhoneDigits("(54) 3222-1234")).toBe("5432221234");
    expect(canonicalPhoneDigits("+55 54 3222-1234")).toBe("5432221234");
    expect(canonicalPhoneDigits("+5554999998888")).toBe("54999998888");
  });

  it("número compartilhado ou incompleto não identifica empresa", () => {
    expect(canonicalPhoneDigits("0800 777 1234")).toBeNull();
    expect(canonicalPhoneDigits("4004-1234")).toBeNull();
    expect(canonicalPhoneDigits("3222-1234")).toBeNull();
    expect(canonicalPhoneDigits(null)).toBeNull();
  });
});
