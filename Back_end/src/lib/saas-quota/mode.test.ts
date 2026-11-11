import { describe, expect, it } from "vitest";
import { entitlementsMode } from "./mode";

describe("entitlementsMode", () => {
  it("padrão é shadow (D36): ausente, vazio ou desconhecido", () => {
    expect(entitlementsMode({})).toBe("shadow");
    expect(entitlementsMode({ SAAS_ENTITLEMENTS_MODE: "" })).toBe("shadow");
    expect(entitlementsMode({ SAAS_ENTITLEMENTS_MODE: "enforec" })).toBe(
      "shadow",
    );
    expect(entitlementsMode({ SAAS_ENTITLEMENTS_MODE: "true" })).toBe("shadow");
  });

  it("aceita off e enforce, sem diferenciar maiúsculas e espaços", () => {
    expect(entitlementsMode({ SAAS_ENTITLEMENTS_MODE: "enforce" })).toBe(
      "enforce",
    );
    expect(entitlementsMode({ SAAS_ENTITLEMENTS_MODE: " ENFORCE " })).toBe(
      "enforce",
    );
    expect(entitlementsMode({ SAAS_ENTITLEMENTS_MODE: "off" })).toBe("off");
  });
});
