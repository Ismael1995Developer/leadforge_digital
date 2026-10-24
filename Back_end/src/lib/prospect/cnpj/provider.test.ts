import { describe, expect, it } from "vitest";
import { NullCnpjEnrichmentProvider } from "./provider";
import { CnpjProviderUnavailableError } from "./types";

describe("NullCnpjEnrichmentProvider", () => {
  it("reporta não configurado", () => {
    expect(new NullCnpjEnrichmentProvider().estaConfigurado()).toBe(false);
  });

  it("enrich() lança CnpjProviderUnavailableError em vez de inventar dado", async () => {
    await expect(
      new NullCnpjEnrichmentProvider().enrich("11222333000181"),
    ).rejects.toBeInstanceOf(CnpjProviderUnavailableError);
  });
});
