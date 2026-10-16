import { describe, expect, it } from "vitest";
import {
  buildAcquisitionAttribution,
  normalizeAcquisitionOrigin,
  sanitizeUtm,
  sanitizeUtmValue,
  UTM_MAX_LENGTH,
} from "./acquisition-attribution";

describe("sanitizeUtmValue", () => {
  it("remove HTML, aspas e caracteres de controle", () => {
    expect(sanitizeUtmValue('<script>alert("x")</script>')).toBe(
      "scriptalertx/script",
    );
    expect(sanitizeUtmValue("a\u0000b\nc")).toBe("abc");
    expect(sanitizeUtmValue("x'; DROP TABLE--")).toBe("x DROP TABLE--");
  });

  it("preserva o que é comum em campanha", () => {
    expect(sanitizeUtmValue("black_friday-2026 / v2")).toBe(
      "black_friday-2026 / v2",
    );
    expect(sanitizeUtmValue("promoção:verão")).toBe("promoção:verão");
  });

  it("corta no limite e descarta vazio/não-string", () => {
    expect(sanitizeUtmValue("a".repeat(500))).toHaveLength(UTM_MAX_LENGTH);
    expect(sanitizeUtmValue("   ")).toBeUndefined();
    expect(sanitizeUtmValue("<>")).toBeUndefined();
    expect(sanitizeUtmValue(42)).toBeUndefined();
    expect(sanitizeUtmValue(undefined)).toBeUndefined();
  });
});

describe("normalizeAcquisitionOrigin", () => {
  const origin = (
    utmSource?: string,
    utmMedium?: string,
    utmCampaign?: string,
  ) =>
    normalizeAcquisitionOrigin(
      sanitizeUtm({ utmSource, utmMedium, utmCampaign }),
    );

  it("Meta pago x orgânico", () => {
    expect(origin("facebook", "cpc")).toBe("META_ADS");
    expect(origin("instagram", "paid_social")).toBe("META_ADS");
    expect(origin("fb", undefined, "campanha-x")).toBe("META_ADS");
    expect(origin("instagram", "bio")).toBe("META_ORGANIC");
  });

  it("Google pago x orgânico", () => {
    expect(origin("google", "cpc")).toBe("GOOGLE_ADS");
    expect(origin("google", "organic")).toBe("GOOGLE_ORGANIC");
    expect(origin("google")).toBe("GOOGLE_ORGANIC");
  });

  it("WhatsApp, indicação e direto", () => {
    expect(origin("whatsapp")).toBe("WHATSAPP");
    expect(origin("indicacao")).toBe("INDICACAO");
    expect(origin("newsletter", "referral")).toBe("INDICACAO");
    expect(origin()).toBe("SITE");
    expect(origin("blog-parceiro", "email")).toBe("SITE");
  });

  it("a dica do servidor vale só sem sinal de UTM", () => {
    expect(normalizeAcquisitionOrigin({}, "PROSPECCAO")).toBe("PROSPECCAO");
    expect(
      normalizeAcquisitionOrigin(
        sanitizeUtm({ utmSource: "google", utmMedium: "cpc" }),
        "PROSPECCAO",
      ),
    ).toBe("GOOGLE_ADS");
  });
});

describe("buildAcquisitionAttribution", () => {
  it("devolve UTM sanitizado e origem", () => {
    const result = buildAcquisitionAttribution({
      utmSource: "Facebook",
      utmMedium: "<b>cpc</b>",
      utmCampaign: "black friday",
    });
    expect(result.origin).toBe("META_ADS");
    expect(result.utm).toMatchObject({
      utmSource: "Facebook",
      utmMedium: "bcpc/b",
      utmCampaign: "black friday",
    });
  });
});
