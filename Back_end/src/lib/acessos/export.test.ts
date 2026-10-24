import { describe, expect, it } from "vitest";
import {
  buildSheet,
  EXPORT_COLUMNS,
  exportFileName,
  generateFilePassword,
  safeCell,
} from "./export";

const linha = (
  over: Partial<Parameters<typeof buildSheet>[0][number]> = {},
) => ({
  platform: "Meta Ads",
  clientName: "Padaria Central",
  identifier: "contato@padaria.test",
  password: "s3nh4",
  url: "https://business.facebook.com",
  status: "ACTIVE",
  notes: "conta do gerente",
  ...over,
});

describe("safeCell — injeção de fórmula", () => {
  it("neutraliza os quatro iniciadores de fórmula", () => {
    expect(safeCell("=1+1")).toBe("'=1+1");
    expect(safeCell("+SOMA(A1)")).toBe("'+SOMA(A1)");
    expect(safeCell("-2+3")).toBe("'-2+3");
    expect(safeCell("@SUM(A1)")).toBe("'@SUM(A1)");
  });

  it("neutraliza tabulação e retorno de carro", () => {
    expect(safeCell("\t=cmd")).toBe("'\t=cmd");
    expect(safeCell("\r=cmd")).toBe("'\r=cmd");
  });

  it("o ataque clássico de execução de comando não passa", () => {
    const ataque = "=cmd|' /C calc'!A0";
    expect(safeCell(ataque).startsWith("'=")).toBe(true);
  });

  it("texto normal não é alterado", () => {
    expect(safeCell("Meta Ads")).toBe("Meta Ads");
    expect(safeCell("conta #2 (principal)")).toBe("conta #2 (principal)");
  });

  it("preserva acentos, cedilha e emoji", () => {
    expect(safeCell("Configuração — açaí 🔐")).toBe("Configuração — açaí 🔐");
  });

  it("nulo e vazio viram string vazia, nunca 'null'", () => {
    expect(safeCell(null)).toBe("");
    expect(safeCell(undefined)).toBe("");
    expect(safeCell("")).toBe("");
  });
});

describe("buildSheet", () => {
  it("com senhas: sete colunas, na ordem combinada", () => {
    const [cabecalho, primeira] = buildSheet([linha()], {
      includeSecrets: true,
    });
    expect(cabecalho).toEqual([...EXPORT_COLUMNS]);
    expect(primeira).toEqual([
      "Meta Ads",
      "Padaria Central",
      "contato@padaria.test",
      "s3nh4",
      "https://business.facebook.com",
      "Ativo",
      "conta do gerente",
    ]);
  });

  it("sem senhas: a coluna NÃO EXISTE — não é coluna oculta", () => {
    const [cabecalho, primeira] = buildSheet([linha()], {
      includeSecrets: false,
    });
    expect(cabecalho).not.toContain("Senha");
    expect(cabecalho).toHaveLength(6);
    // A senha não aparece em célula nenhuma da linha.
    expect(primeira).not.toContain("s3nh4");
    expect(JSON.stringify(primeira)).not.toContain("s3nh4");
  });

  it("sem senhas, nem a senha em memória vaza para a matriz", () => {
    const matriz = buildSheet(
      [linha({ password: "SEGREDO-QUE-NAO-PODE-SAIR" })],
      { includeSecrets: false },
    );
    expect(JSON.stringify(matriz)).not.toContain("SEGREDO-QUE-NAO-PODE-SAIR");
  });

  it("neutraliza fórmula vinda de qualquer campo de texto livre", () => {
    const [, primeira] = buildSheet(
      [
        linha({
          platform: '=HYPERLINK("http://mal.test")',
          notes: "@SUM(1)",
          identifier: "-1",
        }),
      ],
      { includeSecrets: true },
    );
    expect(primeira[0].startsWith("'=")).toBe(true);
    expect(primeira[2].startsWith("'-")).toBe(true);
    expect(primeira[6].startsWith("'@")).toBe(true);
  });

  it("status desconhecido sai como veio, sem quebrar a linha", () => {
    const [, primeira] = buildSheet([linha({ status: "NOVO_STATUS" })], {
      includeSecrets: true,
    });
    expect(primeira[5]).toBe("NOVO_STATUS");
  });

  it("cofre vazio gera só o cabeçalho", () => {
    expect(buildSheet([], { includeSecrets: true })).toEqual([
      [...EXPORT_COLUMNS],
    ]);
  });
});

describe("generateFilePassword", () => {
  it("não repete entre exportações", () => {
    const amostras = new Set(
      Array.from({ length: 200 }, () => generateFilePassword()),
    );
    expect(amostras.size).toBe(200);
  });

  it("evita caracteres ambíguos que atrapalham ditar a senha", () => {
    for (let i = 0; i < 50; i++) {
      expect(generateFilePassword()).not.toMatch(/[O0Il1]/);
    }
  });

  it("agrupa em blocos de 5 para leitura", () => {
    expect(generateFilePassword(20)).toMatch(
      /^[A-Z2-9]{5}-[A-Z2-9]{5}-[A-Z2-9]{5}-[A-Z2-9]{5}$/,
    );
  });
});

describe("exportFileName", () => {
  it("leva escopo e data, sem nome de cliente", () => {
    const nome = exportFileName("myfamily", new Date("2026-09-16T12:00:00Z"));
    expect(nome).toBe("cofre-myfamily-2026-09-16");
  });

  it("higieniza escopo hostil (path traversal não passa)", () => {
    const nome = exportFileName("../../etc/passwd", new Date("2026-01-02"));
    expect(nome).not.toContain("/");
    expect(nome).not.toContain("..");
  });
});
