import { describe, expect, it } from "vitest";
import { postizClientMappingSchema } from "./postiz-validation";

describe("postizClientMappingSchema", () => {
  it("normaliza um vínculo válido", () => {
    expect(
      postizClientMappingSchema.parse({ groupId: " group-a ", enabled: true }),
    ).toEqual({ groupId: "group-a", enabled: true });
  });

  it("rejeita campos extras que poderiam carregar token ou callback", () => {
    expect(
      postizClientMappingSchema.safeParse({
        groupId: "group-a",
        enabled: true,
        apiKey: "não deve entrar",
      }).success,
    ).toBe(false);
  });
});
