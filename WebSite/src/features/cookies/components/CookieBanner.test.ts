import { describe, expect, it } from "vitest";
import { isLegisproTrialPath } from "./CookieBanner";

describe("isLegisproTrialPath", () => {
  it("checkout e cadastro com o Google (076.7) usam o aceite da landing do LegisPro", () => {
    expect(isLegisproTrialPath("/checkout")).toBe(true);
    expect(isLegisproTrialPath("/checkout/obrigado")).toBe(true);
    expect(isLegisproTrialPath("/cadastro/social")).toBe(true);
  });

  it("o resto do site continua pedindo o consentimento", () => {
    for (const path of [
      "/",
      "/login",
      "/cadastro",
      "/cadastro/painel",
      "/cadastro/social/x",
    ]) {
      expect(isLegisproTrialPath(path)).toBe(false);
    }
  });
});
