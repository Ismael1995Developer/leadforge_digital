import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SOURCE_ROOTS } from "../../../../test/source-roots";
import { DefaultTenantConfigError, getDefaultTenantId } from "./default";

const ORIGINAL = process.env.DEFAULT_TENANT_ID;

beforeEach(() => {
  delete process.env.DEFAULT_TENANT_ID;
});

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.DEFAULT_TENANT_ID;
  else process.env.DEFAULT_TENANT_ID = ORIGINAL;
});

describe("getDefaultTenantId", () => {
  it("variável AUSENTE: o tenant histórico, leadforge — a VPS não precisa de variável nova", () => {
    expect(getDefaultTenantId()).toBe("leadforge");
  });

  it("variável com valor: o valor, sem espaços nas pontas", () => {
    process.env.DEFAULT_TENANT_ID = "  meu-tenant  ";

    expect(getDefaultTenantId()).toBe("meu-tenant");
  });

  it.each(["", " ", "   ", "\t", "\n"])(
    "variável DEFINIDA e em branco (%j): falha — nenhum outro tenant é escolhido",
    (valor) => {
      process.env.DEFAULT_TENANT_ID = valor;

      expect(() => getDefaultTenantId()).toThrow(DefaultTenantConfigError);
      expect(() => getDefaultTenantId()).toThrow(/DEFAULT_TENANT_ID/);
    },
  );

  it("a falha é do tipo próprio, para quem quiser distingui-la de erro de banco", () => {
    process.env.DEFAULT_TENANT_ID = "";

    try {
      getDefaultTenantId();
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(DefaultTenantConfigError);
      expect((e as Error).name).toBe("DefaultTenantConfigError");
    }
  });
});

describe("ponto único de leitura da variável", () => {
  /**
   * `auth.ts` tinha DUAS leituras próprias (`?.trim() ?? …`), uma delas com o
   * "leadforge" escrito à mão: com a variável em branco o token saía com
   * `tenantId: ""` e o resto do sistema caía em leadforge em silêncio. Só
   * `default.ts` pode ler `process.env.DEFAULT_TENANT_ID`.
   */
  it("nenhum arquivo de produção, além de default.ts, lê process.env.DEFAULT_TENANT_ID", () => {
    const leitores = SOURCE_ROOTS.flatMap((pasta) => {
      const raiz = join(process.cwd(), pasta);
      return (readdirSync(raiz, { recursive: true }) as string[])
        .filter(
          (f) => /\.(ts|tsx)$/.test(f) && !/\.(test|spec)\.(ts|tsx)$/.test(f),
        )
        .filter((f) =>
          /process\.env\.DEFAULT_TENANT_ID|env\[["']DEFAULT_TENANT_ID["']\]/.test(
            readFileSync(join(raiz, f), "utf8"),
          ),
        )
        .map((f) =>
          relative(process.cwd(), join(raiz, f)).split(sep).join("/"),
        );
    });

    expect(leitores).toEqual(["Back_end/src/lib/tenant/default.ts"]);
  });
});
