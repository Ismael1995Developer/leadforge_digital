import { describe, expect, it, vi } from "vitest";
import {
  canonicalMetaSourceUrl,
  isAllowedMetaHostname,
  isMetaServerTrackingAllowed,
} from "./metaEnvironment";

describe("ambiente Meta", () => {
  it("permite somente os hosts oficiais", () => {
    expect(isAllowedMetaHostname("leadforgedigital.com.br")).toBe(true);
    expect(isAllowedMetaHostname("www.leadforgedigital.com.br")).toBe(true);
    expect(isAllowedMetaHostname("localhost")).toBe(false);
    expect(isAllowedMetaHostname("127.0.0.1")).toBe(false);
    expect(isAllowedMetaHostname("preview.example.com")).toBe(false);
  });

  it("CAPI exige produção e URL oficial", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(
      isMetaServerTrackingAllowed("https://leadforgedigital.com.br/api/leads"),
    ).toBe(true);
    expect(isMetaServerTrackingAllowed("http://localhost:3000/api/leads")).toBe(
      false,
    );
    vi.stubEnv("NODE_ENV", "development");
    expect(
      isMetaServerTrackingAllowed("https://leadforgedigital.com.br/api/leads"),
    ).toBe(false);
    vi.unstubAllEnvs();
  });

  it("não aceita domínio externo como event_source_url", () => {
    expect(
      canonicalMetaSourceUrl("https://cliente.example", "/diagnostico"),
    ).toBe("https://leadforgedigital.com.br/diagnostico");
  });
});
