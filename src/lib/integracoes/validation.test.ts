import { describe, expect, it } from "vitest";
import { integrationConnectionTestSchema } from "./validation";

describe("integrationConnectionTestSchema", () => {
  it("aceita somente a plataforma e não recebe website id do navegador", () => {
    expect(
      integrationConnectionTestSchema.safeParse({ platform: "UMAMI" }).success,
    ).toBe(true);
    expect(
      integrationConnectionTestSchema.safeParse({
        platform: "UMAMI",
        externalId: "website-arbitrario",
      }).success,
    ).toBe(false);
  });
});
