import { describe, expect, it } from "vitest";
import { buildExportFile, csvCell, toCsv } from "./table-export";

describe("exportação de tabela", () => {
  it("CSV com ponto e vírgula, BOM, vírgula decimal e aspas escapadas", () => {
    const csv = toCsv([
      ["Nome", "Valor"],
      ['Ana; "a"', 12.5],
    ]);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toBe('﻿Nome;Valor\r\n"Ana; ""a""";12,5');
  });

  it("célula simples não leva aspas", () => {
    expect(csvCell("abc")).toBe("abc");
    expect(csvCell(3)).toBe("3");
  });

  it("nome do arquivo é higienizado e o formato escolhe o tipo", () => {
    const csv = buildExportFile([["a"]], "csv", "lista de/espera!", "Aba");
    expect(csv.fileName).toBe("lista-de-espera-.csv");
    expect(csv.contentType).toContain("text/csv");
    const xlsx = buildExportFile([["a"]], "xlsx", "x", "Aba");
    expect(xlsx.fileName).toBe("x.xlsx");
    expect(xlsx.contentType).toContain("spreadsheetml");
    expect(xlsx.body.byteLength).toBeGreaterThan(100);
  });
});
