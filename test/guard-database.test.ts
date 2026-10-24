import { readFileSync } from "fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertSafeTestDatabaseUrl,
  BLOCKED_DATABASE_URL,
  isIntegrationTestPath,
  maskDatabaseUrl,
  requireTestDatabaseUrl,
  resolveTestDatabaseUrl,
  UnsafeTestDatabaseError,
} from "./guard-database";

describe("assertSafeTestDatabaseUrl", () => {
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

  it("ABORTA para leadforge_dev — provado que guarda dado real, não é descartável", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgresql://user:pass@localhost:5432/leadforge_dev",
      ),
    ).toThrow(UnsafeTestDatabaseError);
  });

  it("ABORTA para leadforge_staging", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgresql://user:pass@localhost:5432/leadforge_staging",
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

  it("ABORTA quando a URL está ausente", () => {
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

  it("não é enganado por um nome que só CONTÉM 'test' sem ser sufixo real (ex.: 'leadforge_testable' não é 'leadforge_test')", () => {
    // Termina com "_testable", não com "_test" — não deve casar por engano.
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgresql://user:pass@localhost:5432/leadforge_testable",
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
      maskDatabaseUrl("postgresql://user:pass@localhost:5432/leadforge_test"),
    ).toBe("postgresql://localhost:5432/leadforge_test");
  });

  it("devolve um placeholder seguro pra URL malformada, sem lançar", () => {
    expect(maskDatabaseUrl("não é url")).toBe("<DATABASE_URL malformada>");
  });
});

describe("requireTestDatabaseUrl — gate estrito pra suítes de integração destrutivas", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("PERMITIDO: TEST_DATABASE_URL apontando pra leadforge_test", () => {
    vi.stubEnv(
      "TEST_DATABASE_URL",
      "postgresql://user:pass@localhost:5432/leadforge_test",
    );
    expect(() => requireTestDatabaseUrl()).not.toThrow();
    expect(process.env.DATABASE_URL).toBe(
      "postgresql://user:pass@localhost:5432/leadforge_test",
    );
  });

  it("PERMITIDO: TEST_DATABASE_URL apontando pra leadforge_ci", () => {
    vi.stubEnv(
      "TEST_DATABASE_URL",
      "postgresql://user:pass@localhost:5432/leadforge_ci",
    );
    expect(() => requireTestDatabaseUrl()).not.toThrow();
  });

  it("BLOQUEADO: TEST_DATABASE_URL ausente — ABORTA antes de qualquer query, mesmo com DATABASE_URL setada", () => {
    vi.stubEnv("TEST_DATABASE_URL", "");
    vi.stubEnv(
      "DATABASE_URL",
      "postgresql://user:pass@localhost:5432/leadforge_dev",
    );
    expect(() => requireTestDatabaseUrl()).toThrow(UnsafeTestDatabaseError);
  });

  it("BLOQUEADO: TEST_DATABASE_URL ausente NUNCA cai pra DATABASE_URL, mesmo essa sendo segura (_test)", () => {
    // Prova explícita de "não fazer fallback silencioso": mesmo que
    // DATABASE_URL já aponte pra um banco de teste válido, a ausência de
    // TEST_DATABASE_URL ainda aborta — o fallback em si é que é proibido,
    // não só o destino inseguro dele.
    vi.stubEnv("TEST_DATABASE_URL", "");
    vi.stubEnv(
      "DATABASE_URL",
      "postgresql://user:pass@localhost:5432/leadforge_test",
    );
    expect(() => requireTestDatabaseUrl()).toThrow(UnsafeTestDatabaseError);
  });

  it("BLOQUEADO: TEST_DATABASE_URL apontando pra leadforge_dev", () => {
    vi.stubEnv(
      "TEST_DATABASE_URL",
      "postgresql://user:pass@localhost:5432/leadforge_dev",
    );
    expect(() => requireTestDatabaseUrl()).toThrow(UnsafeTestDatabaseError);
  });

  it("BLOQUEADO: TEST_DATABASE_URL apontando pra produção (leadforge)", () => {
    vi.stubEnv(
      "TEST_DATABASE_URL",
      "postgresql://user:pass@prod-host:5432/leadforge",
    );
    expect(() => requireTestDatabaseUrl()).toThrow(UnsafeTestDatabaseError);
  });

  it("BLOQUEADO: TEST_DATABASE_URL apontando pra leadforge_staging", () => {
    vi.stubEnv(
      "TEST_DATABASE_URL",
      "postgresql://user:pass@localhost:5432/leadforge_staging",
    );
    expect(() => requireTestDatabaseUrl()).toThrow(UnsafeTestDatabaseError);
  });
});

describe("resolveTestDatabaseUrl — sem fallback para desenvolvimento", () => {
  it("sem TEST_DATABASE_URL, devolve URL bloqueada — nunca a de desenvolvimento", () => {
    const r = resolveTestDatabaseUrl(undefined);
    expect(r.blocked).toBe(true);
    expect(r.url).toBe(BLOCKED_DATABASE_URL);
    // O nome do banco é a instrução: a mensagem do Prisma diz o que fazer.
    expect(r.url).toContain("DEFINA_TEST_DATABASE_URL");
    // E não pode, em hipótese alguma, apontar para dev/produção.
    expect(r.url).not.toContain("leadforge_dev");
    expect(r.url).not.toContain("leadforge");
  });

  it("string vazia ou só espaços conta como ausente", () => {
    expect(resolveTestDatabaseUrl("").blocked).toBe(true);
    expect(resolveTestDatabaseUrl("   ").blocked).toBe(true);
  });

  it("a URL bloqueada aponta para porta que recusa na hora, sem DNS", () => {
    const u = new URL(BLOCKED_DATABASE_URL);
    expect(u.hostname).toBe("127.0.0.1");
    expect(u.port).toBe("1");
  });

  it("com banco de teste válido, devolve a própria URL", () => {
    const url = "postgresql://user:pass@localhost:5432/leadforge_test";
    expect(resolveTestDatabaseUrl(url)).toEqual({ url, blocked: false });
  });

  it("ABORTA quando TEST_DATABASE_URL aponta para desenvolvimento", () => {
    // Configurar dev de propósito é erro grave: para tudo, não silencia.
    expect(() =>
      resolveTestDatabaseUrl("postgresql://u:p@localhost:5432/leadforge_dev"),
    ).toThrow(UnsafeTestDatabaseError);
  });

  it("ABORTA quando aponta para produção", () => {
    expect(() =>
      resolveTestDatabaseUrl("postgresql://u:p@prod:5432/leadforge"),
    ).toThrow(UnsafeTestDatabaseError);
  });
});

describe("isIntegrationTestPath", () => {
  it("reconhece suíte de integração com separador POSIX e Windows", () => {
    expect(
      isIntegrationTestPath(
        "Back_end/src/lib/financeiro/repo.integration.test.ts",
      ),
    ).toBe(true);
    // No Windows o `testPath` vem com `\` — ancorar só em `/` deixaria a
    // proteção passar batido justamente onde ela foi escrita.
    expect(
      isIntegrationTestPath("C:\proj\src\lib\repo.integration.test.ts"),
    ).toBe(true);
  });

  it("não confunde teste unitário com integração", () => {
    expect(
      isIntegrationTestPath("Back_end/src/lib/financeiro/sensitive.test.ts"),
    ).toBe(false);
    expect(isIntegrationTestPath("src/components/Foo.test.tsx")).toBe(false);
    // "integration" no meio do nome, sem ser o sufixo da convenção.
    expect(
      isIntegrationTestPath("Back_end/src/lib/integration-helper.test.ts"),
    ).toBe(false);
  });
});

describe("o gate não fica verde por integração pulada", () => {
  const ler = (p: string) => readFileSync(p, "utf8");

  it("o pipeline recusa o ambiente ANTES de rodar qualquer etapa", () => {
    // `scripts/ship.sh` chama o gate estrito antes de formatar, gerar Prisma
    // ou executar teste. Sem isso, um `make check` sem banco começaria a
    // rodar e só quebraria lá na frente, ou pior: passaria.
    const ship = ler("scripts/ship.sh");
    expect(ship).toContain("requireTestDatabaseUrl");
    expect(ship).toContain("Verificação não iniciada");
  });

  it("suíte de integração sem banco FALHA — nunca é pulada em silêncio", () => {
    // A diferença importa: `skip` deixaria o gate verde com as integrações
    // obrigatórias fora. O setup global lança, então o arquivo conta como
    // falho e o pipeline fica vermelho.
    const setup = ler("vitest.setup.ts");
    expect(setup).toContain("beforeAll");
    expect(setup).toContain("throw new Error");
    expect(setup).toContain("isIntegrationTestPath");
    expect(setup).not.toContain(".skip");
  });

  it("o script de repair exige confirmar o banco antes de gravar", () => {
    const repair = ler("scripts/repair-production-data.ts");
    expect(repair).toContain("--confirm-database=");
  });
});
