import { describe, expect, it } from "vitest";
import {
  organizationIdFromTenantSlug,
  platformSecretValid,
} from "./platform-auth";

const SECRET = "s".repeat(40);

describe("ponte Legispro → LeadForge", () => {
  it("aceita só o segredo exato e desliga sem segredo forte", () => {
    const env = { LEGISPRO_PLATFORM_SECRET: SECRET };
    expect(platformSecretValid(SECRET, env)).toBe(true);
    expect(platformSecretValid(`${SECRET}x`, env)).toBe(false);
    expect(platformSecretValid(null, env)).toBe(false);
    expect(
      platformSecretValid("curto", { LEGISPRO_PLATFORM_SECRET: "curto" }),
    ).toBe(false);
    expect(platformSecretValid(SECRET, {})).toBe(false);
  });

  it("lê o id da organização do slug do tenant", () => {
    expect(organizationIdFromTenantSlug("org-cmabc12345")).toBe("cmabc12345");
    expect(organizationIdFromTenantSlug("leadforge")).toBeNull();
    expect(organizationIdFromTenantSlug("org-../x")).toBeNull();
    expect(organizationIdFromTenantSlug(7)).toBeNull();
  });
});
