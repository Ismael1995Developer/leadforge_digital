/**
 * Exportação CSV/XLSX do fechamento e dos relatórios por horas.
 *
 * Texto passa por `safeCell` (mesma neutralização de fórmula do Cofre):
 * descrição de tarefa e nome de cliente são digitados por gente e podem
 * começar com "=". Horas e valores saem como NÚMERO no XLSX (somáveis) e com
 * vírgula decimal no CSV (Excel pt-BR). Custo e margem só entram quando o
 * relatório já veio com `canSeeCost`.
 */

import { safeCell } from "@backend/lib/acessos/export";
import { buildWorkbook } from "@backend/lib/acessos/export-file";
import { dayKeyInZone } from "@backend/lib/usuarios/classify-hours";
import {
  BILLING_KIND_LABEL,
  NON_BILLABLE_LABEL,
  RATE_SOURCE_LABEL,
  SOURCE_LABEL,
} from "./labels";
import type { HourlyReport } from "./reports";
import type { BillingRunDetailDTO } from "./types";
import type { ExportFormat, ReportSection } from "./validation";

export type Cell = string | number;
export type Table = Cell[][];

/** Horas decimais com 2 casas (1h30 → 1.5). */
export function hoursOf(seconds: number | null | undefined): number {
  return Math.round(((seconds ?? 0) / 3600) * 100) / 100;
}

/** Centavos → reais (só apresentação; o cálculo é todo em centavos). */
export function reaisOf(cents: number | null | undefined): number {
  return Math.round(cents ?? 0) / 100;
}

function text(value: string | null | undefined): string {
  return safeCell(value ?? "");
}

export function billingRunTable(run: BillingRunDetailDTO): Table {
  const rows: Table = [
    [
      "Data",
      "Origem",
      "Descrição",
      "Executor",
      "Horas",
      "Taxa/hora (R$)",
      "Origem da taxa",
      "Valor (R$)",
      "Faturável",
      "Motivo não faturável",
    ],
  ];
  for (const l of run.lines) {
    rows.push([
      // Dia no fuso do fechamento — o mesmo do período e do demonstrativo.
      dayKeyInZone(new Date(l.sourceOccurredAt), run.timezone),
      SOURCE_LABEL[l.sourceType] ?? l.sourceType,
      text(l.description),
      text(l.performerName),
      hoursOf(l.workedSeconds),
      reaisOf(l.hourlyRateCents),
      RATE_SOURCE_LABEL[l.rateSource] ?? l.rateSource,
      reaisOf(l.amountCents),
      l.billable ? "Sim" : "Não",
      l.nonBillableReason
        ? (NON_BILLABLE_LABEL[l.nonBillableReason] ?? l.nonBillableReason)
        : "",
    ]);
  }
  rows.push([]);
  rows.push(["Total horas projeto", hoursOf(run.projectSeconds)]);
  rows.push(["Total horas chamado", hoursOf(run.ticketSeconds)]);
  rows.push(["Horas não faturáveis", hoursOf(run.nonBillableSeconds)]);
  rows.push(["Taxas fixas (R$)", reaisOf(run.fixedFeesAmountCents)]);
  rows.push(["Total (R$)", reaisOf(run.totalAmountCents)]);
  return rows;
}

export function reportTable(
  report: HourlyReport,
  section: ReportSection,
): Table {
  switch (section) {
    case "horas": {
      const header: Cell[] = [
        "Colaborador",
        "Horas totais",
        "Horas faturáveis",
        "Horas não faturáveis",
        "Valor faturável (R$)",
      ];
      if (report.canSeeCost) header.push("Custo (R$)");
      return [
        header,
        ...report.byUser.map((r) => {
          const row: Cell[] = [
            text(r.name),
            hoursOf(r.totalSeconds),
            hoursOf(r.billableSeconds),
            hoursOf(r.nonBillableSeconds),
            reaisOf(r.amountCents),
          ];
          if (report.canSeeCost) row.push(reaisOf(r.laborCostCents));
          return row;
        }),
      ];
    }
    case "projetos":
      return [
        [
          "Projeto",
          "Cliente",
          "Estimado (h)",
          "Realizado no período (h)",
          "Realizado total (h)",
          "Faturável (h)",
          "Chamados vinculados não faturáveis (h)",
          "Valor horas (R$)",
          "Taxas fixas (R$)",
          "Taxas/hora (R$)",
        ],
        ...report.byProject.map((r) => [
          text(r.name),
          text(r.clientName),
          hoursOf(r.estimatedMinutes * 60),
          hoursOf(r.actualSeconds),
          hoursOf(r.actualAllTimeSeconds),
          hoursOf(r.billableSeconds),
          hoursOf(r.linkedTicketNonBillableSeconds),
          reaisOf(r.amountCents),
          reaisOf(r.fixedFeesAmountCents),
          r.rates.map((c) => reaisOf(c).toFixed(2)).join(" / "),
        ]),
      ];
    case "chamados":
      return [
        [
          "Chamado",
          "Cliente",
          "Faturamento",
          "Estimado (h)",
          "Realizado no período (h)",
          "Realizado total (h)",
          "Faturável (h)",
          "Taxa/hora (R$)",
          "Valor (R$)",
        ],
        ...report.byTicket.map((r) => [
          text(r.label),
          text(r.clientName),
          BILLING_KIND_LABEL[r.billingKind] ?? r.billingKind,
          r.estimatedMinutes == null ? "" : hoursOf(r.estimatedMinutes * 60),
          hoursOf(r.actualSeconds),
          hoursOf(r.actualAllTimeSeconds),
          hoursOf(r.billableSeconds),
          r.hourlyRateCents == null ? "" : reaisOf(r.hourlyRateCents),
          reaisOf(r.amountCents),
        ]),
      ];
    case "clientes":
      return [
        [
          "Cliente",
          "Horas projeto",
          "Horas chamado",
          "Horas não faturáveis",
          "Faturável (R$)",
          "Sem fechamento (R$)",
          "A faturar (R$)",
          "Faturado (R$)",
        ],
        ...report.byClient.map((r) => [
          text(r.name),
          hoursOf(r.projectSeconds),
          hoursOf(r.ticketSeconds),
          hoursOf(r.nonBillableSeconds),
          reaisOf(r.billableAmountCents),
          reaisOf(r.toBillAmountCents),
          reaisOf(r.finalizedAmountCents),
          reaisOf(r.billedAmountCents),
        ]),
      ];
    case "estimado":
      return [
        [
          "Tipo",
          "Item",
          "Estimado (h)",
          "Realizado (h)",
          "Diferença (h)",
          "Diferença (%)",
        ],
        ...report.estimateVsActual.map((r) => [
          r.kind === "PROJECT" ? "Projeto" : "Chamado",
          text(r.label),
          hoursOf(r.estimatedMinutes * 60),
          hoursOf(r.actualSeconds),
          hoursOf(r.differenceSeconds),
          r.differencePercent == null ? "" : r.differencePercent,
        ]),
      ];
  }
}

function csvCell(cell: Cell): string {
  const raw = typeof cell === "number" ? String(cell).replace(".", ",") : cell;
  return /[;"\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

/** CSV com ";" e BOM — o Excel pt-BR abre acentuado e em colunas. */
export function toCsv(table: Table): string {
  return "\uFEFF" + table.map((row) => row.map(csvCell).join(";")).join("\r\n");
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
