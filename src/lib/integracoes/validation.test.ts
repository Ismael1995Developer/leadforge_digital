import { describe, expect, it } from "vitest";
import {
  integrationConnectionTestSchema,
  integrationUpsertSchema,
} from "./validation";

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

describe("integrationUpsertSchema — website id do Umami", () => {
  it("aceita o website id (UUID), inclusive com espaços em volta", () => {
    const parsed = integrationUpsertSchema.safeParse({
      platform: "UMAMI",
      externalId: "  2c05b0fa-99a4-45b5-8c51-2d4b8e0444b9 ",
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.externalId).toBe(
      "2c05b0fa-99a4-45b5-8c51-2d4b8e0444b9",
    );
  });

  it.each([
    [
      "URL da página do site",
      "https://umami.example.com/websites/2c05b0fa-99a4-45b5-8c51-2d4b8e0444b9",
    ],
    ["link de compartilhamento", "https://umami.example.com/share/Xy7aB9"],
    ["texto qualquer", "leadforge digital"],
  ])("recusa %s com mensagem que diz o formato certo", (_caso, externalId) => {
    const parsed = integrationUpsertSchema.safeParse({
      platform: "UMAMI",
      externalId,
    });
    expect(parsed.success).toBe(false);
    const issue = parsed.error!.issues[0]!;
    expect(issue.path).toEqual(["externalId"]);
    expect(issue.message).toMatch(/website id/);
  });

  it("sem website id continua aceito (desligar/remover não exige id)", () => {
    expect(
      integrationUpsertSchema.safeParse({ platform: "UMAMI", externalId: "" })
        .success,
    ).toBe(true);
  });

  it("as outras plataformas mantêm ids livres", () => {
    expect(
      integrationUpsertSchema.safeParse({
        platform: "META_ADS",
        externalId: "act_123456789",
      }).success,
    ).toBe(true);
  });
});
