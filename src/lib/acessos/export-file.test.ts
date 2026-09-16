/**
 * Prova que a exportação sensível sai CIFRADA de verdade.
 *
 * O teste que importa é o de conteúdo em claro: se a senha do cofre aparecer
 * nos bytes do arquivo, a proteção é decorativa — foi exatamente o que o
 * `password` do SheetJS entregava.
 */

import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { buildSheet, generateFilePassword } from "./export";
import { buildWorkbook, encryptToZip, looksEncrypted } from "./export-file";

const SEGREDO = "SenhaDoCofre-NaoPodeVazar-42";

const linhas = [
  {
    platform: "Meta Ads",
    clientName: "Padaria Central",
    identifier: "contato@padaria.test",
    password: SEGREDO,
    url: "https://business.facebook.com",
    status: "ACTIVE",
    notes: "conta do gerente",
  },
];

describe("planilha em memória", () => {
  it("o XLSX cru contém os dados e é legível — por isso precisa ser cifrado", () => {
    const xlsx = buildWorkbook(buildSheet(linhas, { includeSecrets: true }));
    const lido = XLSX.read(xlsx, { type: "buffer" });
    const matriz = XLSX.utils.sheet_to_json<string[]>(
      lido.Sheets[lido.SheetNames[0]],
      { header: 1 },
    );
    expect(matriz[0]).toContain("Senha");
    expect(matriz[1]).toContain(SEGREDO);
    // Sem cifrar, o segredo está ali nos bytes.
    expect(xlsx.toString("latin1")).toContain("xl/workbook.xml");
  });
});

describe("ZIP cifrado", () => {
  it("o conteúdo NÃO aparece em claro nos bytes do arquivo", async () => {
    const xlsx = buildWorkbook(buildSheet(linhas, { includeSecrets: true }));
    const zip = await encryptToZip({
      content: xlsx,
      entryName: "cofre.xlsx",
      password: generateFilePassword(),
    });

    const bytes = zip.toString("latin1");
    expect(bytes).not.toContain(SEGREDO);
    expect(bytes).not.toContain("contato@padaria.test");
    // O XML interno do XLSX também não pode estar legível.
    expect(bytes).not.toContain("xl/workbook.xml");
  });

  it("usa WinZip AES, não a 'proteção' que o SheetJS oferece", async () => {
    const zip = await encryptToZip({
      content: Buffer.from("qualquer coisa"),
      entryName: "x.xlsx",
      password: "SENHA-DE-TESTE",
    });
    expect(looksEncrypted(zip)).toBe(true);
  });

  it("senhas diferentes produzem arquivos diferentes", async () => {
    const conteudo = buildWorkbook(
      buildSheet(linhas, { includeSecrets: true }),
    );
    const [a, b] = await Promise.all([
      encryptToZip({ content: conteudo, entryName: "c.xlsx", password: "AAA" }),
      encryptToZip({ content: conteudo, entryName: "c.xlsx", password: "BBB" }),
    ]);
    expect(a.equals(b)).toBe(false);
  });

  it("exportação sem senhas continua sem o segredo, cifrada ou não", async () => {
    const xlsx = buildWorkbook(buildSheet(linhas, { includeSecrets: false }));
    expect(xlsx.toString("latin1")).not.toContain(SEGREDO);

    const lido = XLSX.read(xlsx, { type: "buffer" });
    const matriz = XLSX.utils.sheet_to_json<string[]>(
      lido.Sheets[lido.SheetNames[0]],
      { header: 1 },
    );
    expect(matriz[0]).not.toContain("Senha");
  });

  it("caracteres especiais sobrevivem à ida e volta pela planilha", () => {
    const especiais = {
      ...linhas[0],
      platform: "Configuração — açaí 🔐",
      notes: 'aspas "duplas" e ; ponto e vírgula',
    };
    const xlsx = buildWorkbook(
      buildSheet([especiais], { includeSecrets: true }),
    );
    const lido = XLSX.read(xlsx, { type: "buffer" });
    const matriz = XLSX.utils.sheet_to_json<string[]>(
      lido.Sheets[lido.SheetNames[0]],
      { header: 1 },
    );
    expect(matriz[1][0]).toBe("Configuração — açaí 🔐");
    expect(matriz[1][6]).toBe('aspas "duplas" e ; ponto e vírgula');
  });

  it("célula com fórmula chega neutralizada na planilha final", () => {
    const hostil = { ...linhas[0], notes: '=HYPERLINK("http://mal.test")' };
    const xlsx = buildWorkbook(buildSheet([hostil], { includeSecrets: true }));
    const lido = XLSX.read(xlsx, { type: "buffer" });
    const aba = lido.Sheets[lido.SheetNames[0]];
    const matriz = XLSX.utils.sheet_to_json<string[]>(aba, { header: 1 });
    expect(matriz[1][6].startsWith("'=")).toBe(true);
    // Nenhuma célula da planilha é do tipo fórmula.
    for (const chave of Object.keys(aba)) {
      if (chave.startsWith("!")) continue;
      expect((aba[chave] as { f?: string }).f).toBeUndefined();
    }
  });
});
