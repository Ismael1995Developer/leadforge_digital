import { describe, expect, it } from "vitest";
import { createUserSchema, updateUserSchema } from "./validation";
import { canLoginWithPassword } from "./types";

const base = {
  name: "Agente Teste",
  email: "agente@exemplo.test",
  role: "colaborador" as const,
  spaces: ["myfamily"],
};

const messages = (r: {
  success: boolean;
  error?: { issues: { message: string }[] };
}) => (r.success ? [] : (r.error?.issues ?? []).map((i) => i.message));

describe("createUserSchema — humano × IA", () => {
  it("sem tipo, a conta é HUMANA e exige senha", () => {
    expect(messages(createUserSchema.safeParse(base))).toContain(
      "A senha deve ter ao menos 8 caracteres",
    );
    const ok = createUserSchema.parse({ ...base, password: "12345678" });
    expect(ok.kind).toBe("HUMAN");
  });

  it("IA é criada sem senha", () => {
    const ok = createUserSchema.parse({ ...base, kind: "AI" });
    expect(ok.kind).toBe("AI");
    expect(ok.password).toBeUndefined();
  });

  it("IA com senha é recusada: o acesso dela é por chave de API", () => {
    expect(
      messages(
        createUserSchema.safeParse({ ...base, kind: "AI", password: "123456" }),
      ),
    ).toContain(
      "Usuário de IA não tem senha: o acesso dele é por chave de API.",
    );
  });

  it("IA nunca é administradora", () => {
    expect(
      messages(
        createUserSchema.safeParse({ ...base, kind: "AI", role: "admin" }),
      ),
    ).toContain("Usuário de IA não pode ser administrador.");
  });

  it("o tipo não muda depois de criado: a edição ignora `kind`", () => {
    const r = updateUserSchema.parse({ kind: "AI", name: "Outro nome" });
    expect(r).not.toHaveProperty("kind");
  });
});

describe("canLoginWithPassword", () => {
  it("só conta humana, ativa e com senha entra pela tela de login", () => {
    const base = { active: true, kind: "HUMAN" as const, hasPassword: true };
    expect(canLoginWithPassword(base)).toBe(true);
    expect(canLoginWithPassword({ ...base, active: false })).toBe(false);
    expect(canLoginWithPassword({ ...base, kind: "AI" })).toBe(false);
  });

  it("Feature-076: conta só com login social (sem senha) não entra por senha", () => {
    const social = { active: true, kind: "HUMAN" as const, hasPassword: false };
    expect(canLoginWithPassword(social)).toBe(false);
  });
});
