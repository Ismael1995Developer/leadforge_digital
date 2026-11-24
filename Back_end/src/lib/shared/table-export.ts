/**
 * Exportação de tabela em CSV/XLSX, comum a vários domínios (Feature-058.9: saiu
 * de `faturamento-horas/export` na 4ª vez que foi reaproveitada — fechamento,
 * relatório do suporte, inscritos da lista de espera e respostas do NPS).
 *
 * CSV com ";" e BOM (o Excel pt-BR abre acentuado e em colunas); número sai com
 * vírgula decimal. Quem monta a tabela é responsável por neutralizar texto que
 * começa como fórmula (`safeCell`, em `lib/acessos/export`).
 */

import { buildWorkbook } from "@backend/lib/acessos/export-file";

export type Cell = string | number;
export type Table = Cell[][];
export type ExportFormat = "csv" | "xlsx";

export function csvCell(cell: Cell): string {
  const raw = typeof cell === "number" ? String(cell).replace(".", ",") : cell;
  return /[;"\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

/** CSV com ";" e BOM — o Excel pt-BR abre acentuado e em colunas. */
export function toCsv(table: Table): string {
  return "﻿" + table.map((row) => row.map(csvCell).join(";")).join("\r\n");
}

export interface ExportFile {
  body: ArrayBuffer;
  contentType: string;
  fileName: string;
}

export function buildExportFile(
  table: Table,
  format: ExportFormat,
  baseName: string,
  sheetName: string,
): ExportFile {
  const safeName = baseName.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 80);
  if (format === "xlsx") {
    const buf = buildWorkbook(table, sheetName);
    return {
      body: buf.buffer.slice(
        buf.byteOffset,
        buf.byteOffset + buf.byteLength,
      ) as ArrayBuffer,
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      fileName: `${safeName}.xlsx`,
    };
  }
  return {
    body: new TextEncoder().encode(toCsv(table)).buffer as ArrayBuffer,
    contentType: "text/csv; charset=utf-8",
    fileName: `${safeName}.csv`,
  };
}
