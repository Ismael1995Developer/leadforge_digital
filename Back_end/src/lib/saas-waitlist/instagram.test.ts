import { describe, expect, it } from "vitest";
import { normalizeInstagram, subscribeSchema } from "./repository";

const base = {
  name: "Ana Souza",
  email: "ana@example.com",
  consent: true as const,
  consentVersion: 1,
};

describe("instagram na inscrição da lista de espera", () => {
  it("normaliza o usuário com ou sem @", () => {
    const parsed = subscribeSchema.safeParse({
      ...base,
      instagram: " escritorio.ana ",
    });
    expect(parsed.success).toBe(true);
    expect(normalizeInstagram(" escritorio.ana ")).toBe("@escritorio.ana");
    expect(normalizeInstagram("@escritorio.ana")).toBe("@escritorio.ana");
  });

  it("aceita inscrição sem Instagram", () => {
    const parsed = subscribeSchema.safeParse(base);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.instagram).toBeUndefined();
  });

  it("recusa texto que não é um usuário", () => {
    const parsed = subscribeSchema.safeParse({
      ...base,
      instagram: "não é um perfil",
    });
    expect(parsed.success).toBe(false);
    expect(normalizeInstagram("não é um perfil")).toBe("invalid");
  });
});
