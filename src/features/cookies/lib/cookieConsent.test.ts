import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import {
  COOKIE_CONSENT_NAME,
  COOKIE_CONSENT_VERSION,
  parseCookieConsent,
  readConsentFromRequest,
  hasMarketingConsentFromRequest,
} from "./cookieConsent";

const RAW = JSON.stringify({
  necessary: true,
  analytics: true,
  marketing: false,
  functional: true,
  version: COOKIE_CONSENT_VERSION,
  timestamp: "2026-01-01T00:00:00.000Z",
});

describe("parseCookieConsent", () => {
  it("retorna null sem cookie", () => {
    expect(parseCookieConsent(undefined)).toBeNull();
    expect(parseCookieConsent(null)).toBeNull();
    expect(parseCookieConsent("")).toBeNull();
  });

  it("retorna null com JSON inválido, sem lançar", () => {
    expect(parseCookieConsent("{not json")).toBeNull();
  });

  it("necessary é sempre true, mesmo se o cookie disser o contrário", () => {
    const tampered = JSON.stringify({
      necessary: false,
      marketing: true,
      version: COOKIE_CONSENT_VERSION,
    });
    expect(parseCookieConsent(tampered)?.necessary).toBe(true);
  });

  it("consentimento sem versão ou com versão antiga é inválido", () => {
    expect(parseCookieConsent("{}")).toBeNull();
    expect(parseCookieConsent(JSON.stringify({ version: 0 }))).toBeNull();
  });

  it("categorias ausentes viram false, não undefined", () => {
    const parsed = parseCookieConsent(
      JSON.stringify({ version: COOKIE_CONSENT_VERSION }),
    );
    expect(parsed).toEqual({
      necessary: true,
      analytics: false,
      marketing: false,
      functional: false,
      version: COOKIE_CONSENT_VERSION,
      timestamp: "",
    });
  });
});

describe("readConsentFromRequest / hasMarketingConsentFromRequest", () => {
  function requestWithCookie(raw: string | null): NextRequest {
    return new NextRequest("https://leadforgedigital.com.br/", {
      headers: raw
        ? { cookie: `${COOKIE_CONSENT_NAME}=${encodeURIComponent(raw)}` }
        : {},
    });
  }

  it("sem cookie: sem consentimento de marketing", () => {
    expect(hasMarketingConsentFromRequest(requestWithCookie(null))).toBe(false);
  });

  it("lê o cookie codificado (como o cliente grava)", () => {
    const consent = readConsentFromRequest(requestWithCookie(RAW));
    expect(consent).toEqual({
      necessary: true,
      analytics: true,
      marketing: false,
      functional: true,
      version: COOKIE_CONSENT_VERSION,
      timestamp: "2026-01-01T00:00:00.000Z",
    });
    expect(hasMarketingConsentFromRequest(requestWithCookie(RAW))).toBe(false);
  });

  it("marketing true habilita o gate da CAPI", () => {
    const raw = JSON.stringify({
      analytics: false,
      marketing: true,
      functional: false,
      version: COOKIE_CONSENT_VERSION,
      timestamp: "x",
    });
    expect(hasMarketingConsentFromRequest(requestWithCookie(raw))).toBe(true);
  });
});
