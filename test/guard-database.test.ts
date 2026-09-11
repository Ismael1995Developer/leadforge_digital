import { describe, expect, it } from "vitest";
import {
  assertSafeTestDatabaseUrl,
  maskDatabaseUrl,
  UnsafeTestDatabaseError,
} from "./guard-database";

describe("assertSafeTestDatabaseUrl", () => {
  it("aceita banco de dev (_dev)", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgresql://user:pass@localhost:5432/leadforge_dev",
      ),
    ).not.toThrow();
  });

  it("aceita banco de teste dedicado (_test)", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgresql://user:pass@localhost:5432/leadforge_test",
      ),
    ).not.toThrow();
  });

  it("aceita banco de CI (_ci)", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgresql://user:pass@localhost:5432/leadforge_ci",
      ),
    ).not.toThrow();
  });

  it("ABORTA para o nome de produção (sem sufixo) — o cenário mais perigoso", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgresql://user:pass@prod-host:5432/leadforge",
      ),
    ).toThrow(UnsafeTestDatabaseError);
  });

  it("ABORTA para um banco desconhecido, mesmo que pareça inofensivo", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgresql://user:pass@localhost:5432/qualquer_coisa",
      ),
    ).toThrow(UnsafeTestDatabaseError);
  });

  it("ABORTA quando DATABASE_URL está ausente", () => {
    expect(() => assertSafeTestDatabaseUrl(undefined)).toThrow(
      UnsafeTestDatabaseError,
    );
    expect(() => assertSafeTestDatabaseUrl("")).toThrow(
      UnsafeTestDatabaseError,
    );
  });

  it("ABORTA para URL malformada, em vez de deixar passar por engano", () => {
    expect(() => assertSafeTestDatabaseUrl("isso não é uma url")).toThrow(
      UnsafeTestDatabaseError,
    );
  });

  it("não é enganado por um nome que só CONTÉM 'dev'/'test' sem ser sufixo real (ex.: 'leadforge_developer' não é 'leadforge_dev')", () => {
    // Termina com "_developer", não com "_dev" — não deve casar por engano.
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgresql://user:pass@localhost:5432/leadforge_developer",
      ),
    ).toThrow(UnsafeTestDatabaseError);
  });

  it("a mensagem de erro nunca inclui usuário/senha da connection string", () => {
    const err = (() => {
      try {
        assertSafeTestDatabaseUrl(
          "postgresql://secretuser:secretpass123@prod-host:5432/leadforge",
        );
      } catch (e) {
        return e as Error;
      }
      return null;
    })();
    expect(err).toBeInstanceOf(UnsafeTestDatabaseError);
    expect(err?.message).not.toContain("secretuser");
    expect(err?.message).not.toContain("secretpass123");
  });
});

describe("maskDatabaseUrl", () => {
  it("remove usuário e senha, preserva host/porta/nome do banco", () => {
    expect(
      maskDatabaseUrl("postgresql://user:pass@localhost:5432/leadforge_dev"),
    ).toBe("postgresql://localhost:5432/leadforge_dev");
  });

  it("devolve um placeholder seguro pra URL malformada, sem lançar", () => {
    expect(maskDatabaseUrl("não é url")).toBe("<DATABASE_URL malformada>");
  });
});
