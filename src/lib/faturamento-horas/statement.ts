/**
 * Relatório mensal do Client — montagem e HTML, regras PURAS.
 *
 * Lê só as linhas CONGELADAS de um fechamento (BillingLine ativa): nunca
 * recalcula valor nem consulta taxa de hoje. O total do relatório é o total
 * do fechamento; se a soma das linhas não bater, o relatório acusa a
 * inconsistência e o envio é bloqueado.
 *
 * Allowlist do que chega ao Client — nada fora disto é lido para o HTML:
 * - nome do projeto, protocolo e assunto do chamado;
 * - horas, valor/hora e valor de cada item cobrado;
 * - taxas fixas (Beta, garantia estendida);
 * - no modo DETALHADO: data e título da tarefa de cada apontamento;
 * - itens sem cobrança, com horas e o motivo em linguagem do Client.
 * Nunca: custo, margem, LaborCostRate, colaborador, origem da taxa, notas
 * internas, ids.
 */

import type { BillingLineSource, BillingRunStatus } from "@prisma/client";
import { formatCurrencyValue } from "@/lib/currency";
import { escapeHtml } from "@/lib/shared/html";
import { emailShell } from "@/lib/email/layout/shell";
import { zonedDate } from "@/lib/usuarios/classify-hours";

export const STATEMENT_MODES = ["RESUMIDO", "DETALHADO"] as const;
export type StatementMode = (typeof STATEMENT_MODES)[number];

/** Como o Client lê um item sem cobrança — nunca o rótulo interno. */
export const COVERED_REASON_LABEL: Record<string, string> = {
  NON_BILLABLE_WARRANTY: "Coberto pela garantia",
  NON_BILLABLE_PROJECT: "Coberto pelo projeto",
  NON_BILLABLE_OTHER: "Sem cobrança",
};

const FEE_LABEL: Record<string, string> = {
  BETA_MONITORING_FEE: "Monitoramento Beta",
  EXTENDED_WARRANTY_FEE: "Garantia estendida",
};

const MONTHS = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

export interface StatementLineInput {
  sourceType: BillingLineSource;
  projectPlanId: string | null;
  ticketId: string | null;
  taskId: string | null;
  workedSeconds: number | null;
  hourlyRateCents: number | null;
  amountCents: number;
  billable: boolean;
  nonBillableReason: string | null;
  sourceOccurredAt: string;
  released: boolean;
}

export interface StatementInput {
  run: {
    status: BillingRunStatus;
    periodStartDate: string;
    periodEndDate: string;
    timezone: string;
    projectAmountCents: number;
    ticketAmountCents: number;
    fixedFeesAmountCents: number;
    totalAmountCents: number;
  };
  clientName: string;
  lines: StatementLineInput[];
  projectNames: Map<string, string>;
  tickets: Map<string, { protocol: string; subject: string | null }>;
  /** Só no modo DETALHADO. */
  taskTitles: Map<string, string>;
  mode: StatementMode;
}

export interface StatementEntry {
  date: string;
  description: string;
  seconds: number;
  amountCents: number;
}

export interface StatementRow {
  label: string;
  detail: string | null;
  seconds: number | null;
  rateCents: number | null;
  amountCents: number;
  entries: StatementEntry[];
}

export interface CoveredRow {
  label: string;
  seconds: number;
  reason: string;
}

export interface ClientStatement {
  mode: StatementMode;
  periodLabel: string;
  clientName: string;
  projects: StatementRow[];
  tickets: StatementRow[];
  covered: CoveredRow[];
  summary: {
    projectsCents: number;
    ticketsCents: number;
    otherCents: number;
    totalCents: number;
  };
  /** Inconsistências críticas — com qualquer uma, o envio é bloqueado. */
  issues: string[];
}

function lastDayOfMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

const brDate = (iso: string) =>
  `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** "Setembro/2026" quando o período é o mês inteiro; senão o intervalo. */
export function statementPeriodLabel(start: string, end: string): string {
  const [y, m, d] = start.split("-").map(Number);
  const [ey, em, ed] = end.split("-").map(Number);
  if (d === 1 && y === ey && m === em && ed === lastDayOfMonth(y, m)) {
    return `${MONTHS[m - 1]}/${y}`;
  }
  return `${brDate(start)} a ${brDate(end)}`;
}

export function fmtStatementMoney(cents: number): string {
  return `R$ ${formatCurrencyValue(cents / 100)}`;
}

/** "18h00", "1h30" — o formato do relatório ao Client. */
export function fmtStatementHours(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}`;
}

function localDay(iso: string, timezone: string): string {
  const z = zonedDate(new Date(iso), timezone);
  return `${String(z.day).padStart(2, "0")}/${String(z.month).padStart(2, "0")}/${z.year}`;
}

export function buildClientStatement(input: StatementInput): ClientStatement {
  const { run, mode } = input;
  const active = input.lines.filter((l) => !l.released);
  const detailed = mode === "DETALHADO";
  const projectRows = new Map<string, StatementRow>();
  const feeRows: StatementRow[] = [];
  const ticketRows = new Map<string, StatementRow>();
  const covered = new Map<string, CoveredRow>();
  let projectTime = 0;
  let fees = 0;
  let ticketTime = 0;

  const ticketLabel = (id: string | null) => {
    const t = id ? input.tickets.get(id) : undefined;
    if (!t) return "Chamado";
    return t.subject ? `${t.protocol} — ${t.subject}` : t.protocol;
  };
  const projectName = (id: string | null) =>
    (id ? input.projectNames.get(id) : undefined) ?? "Projeto";

  const addTime = (
    rows: Map<string, StatementRow>,
    key: string,
    label: string,
    line: StatementLineInput,
  ) => {
    const seconds = line.workedSeconds ?? 0;
    let row = rows.get(key);
    if (!row) {
      row = {
        label,
        detail: null,
        seconds: 0,
        rateCents: line.hourlyRateCents,
        amountCents: 0,
        entries: [],
      };
      rows.set(key, row);
    }
    row.seconds = (row.seconds ?? 0) + seconds;
    row.amountCents += line.amountCents;
    if (detailed) {
      row.entries.push({
        date: localDay(line.sourceOccurredAt, run.timezone),
        description:
          (line.taskId ? input.taskTitles.get(line.taskId) : undefined) ??
          "Atendimento",
        seconds,
        amountCents: line.amountCents,
      });
    }
  };

  for (const line of active) {
    if (line.sourceType === "BETA_MONITORING_FEE") {
      fees += line.amountCents;
      feeRows.push(feeRow(projectName(line.projectPlanId), line));
      continue;
    }
    if (line.sourceType === "EXTENDED_WARRANTY_FEE") {
      fees += line.amountCents;
      feeRows.push(feeRow(projectName(line.projectPlanId), line));
      continue;
    }
    if (!line.billable) {
      const key = line.ticketId ?? line.projectPlanId ?? "outros";
      const label =
        line.sourceType === "TICKET_TIME"
          ? ticketLabel(line.ticketId)
          : projectName(line.projectPlanId);
      const row = covered.get(key) ?? {
        label,
        seconds: 0,
        reason:
          COVERED_REASON_LABEL[line.nonBillableReason ?? ""] ?? "Sem cobrança",
      };
      row.seconds += line.workedSeconds ?? 0;
      covered.set(key, row);
      continue;
    }
    if (line.sourceType === "PROJECT_TIME") {
      projectTime += line.amountCents;
      addTime(
        projectRows,
        `${line.projectPlanId}:${line.hourlyRateCents}`,
        projectName(line.projectPlanId),
        line,
      );
    } else {
      ticketTime += line.amountCents;
      addTime(
        ticketRows,
        `${line.ticketId}:${line.hourlyRateCents}`,
        ticketLabel(line.ticketId),
        line,
      );
    }
  }

  const issues: string[] = [];
  if (projectTime !== run.projectAmountCents)
    issues.push("Horas de projeto não batem com o total do fechamento.");
  if (fees !== run.fixedFeesAmountCents)
    issues.push("Taxas fixas não batem com o total do fechamento.");
  if (ticketTime !== run.ticketAmountCents)
    issues.push("Horas de chamado não batem com o total do fechamento.");
  if (projectTime + fees + ticketTime !== run.totalAmountCents)
    issues.push("A soma dos itens não bate com o total do fechamento.");

  return {
    mode,
    periodLabel: statementPeriodLabel(run.periodStartDate, run.periodEndDate),
    clientName: input.clientName,
    projects: [...projectRows.values(), ...feeRows],
    tickets: [...ticketRows.values()],
    covered: [...covered.values()],
    summary: {
      projectsCents: projectTime + fees,
      ticketsCents: ticketTime,
      otherCents: 0,
      totalCents: run.totalAmountCents,
    },
    issues,
  };
}

function feeRow(project: string, line: StatementLineInput): StatementRow {
  return {
    label: project,
    detail: FEE_LABEL[line.sourceType] ?? null,
    seconds: null,
    rateCents: null,
    amountCents: line.amountCents,
    entries: [],
  };
}

// ---------------------------------------------------------------- HTML

const cell = "padding:8px 10px;border-bottom:1px solid #eef0f3;";
const num = `${cell}text-align:right;white-space:nowrap;`;

const sub = "color:#6b7280;font-size:12px;";

// Duas colunas (descrição | valor): cabe na largura de um celular.
function rowHtml(r: StatementRow): string {
  const meta =
    r.detail ??
    [
      r.seconds != null ? fmtStatementHours(r.seconds) : null,
      r.rateCents != null ? `${fmtStatementMoney(r.rateCents)}/h` : null,
    ]
      .filter(Boolean)
      .join(" × ");
  const name = meta
    ? `${escapeHtml(r.label)}<br/><span style="${sub}">${escapeHtml(meta)}</span>`
    : escapeHtml(r.label);
  const main = `<tr><td style="${cell}">${name}</td><td style="${num}font-weight:bold;">${fmtStatementMoney(r.amountCents)}</td></tr>`;
  const entries = r.entries
    .map(
      (e) =>
        `<tr><td style="${cell}padding-left:22px;${sub}color:#4b5563;">${e.date} · ${escapeHtml(e.description)} · ${fmtStatementHours(e.seconds)}</td><td style="${num}${sub}color:#4b5563;">${fmtStatementMoney(e.amountCents)}</td></tr>`,
    )
    .join("");
  return main + entries;
}

function section(title: string, rows: StatementRow[]): string {
  if (!rows.length) return "";
  return `<h2 style="font-size:14px;letter-spacing:.04em;text-transform:uppercase;color:#0B1F66;margin:24px 0 8px;">${title}</h2>
<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;">${rows.map(rowHtml).join("")}</table>`;
}

function coveredSection(rows: CoveredRow[]): string {
  if (!rows.length) return "";
  const body = rows
    .map(
      (r) =>
        `<tr><td style="${cell}">${escapeHtml(r.label)}<br/><span style="${sub}">${escapeHtml(r.reason)} · ${fmtStatementHours(r.seconds)}</span></td><td style="${num}color:#6b7280;">Sem cobrança</td></tr>`,
    )
    .join("");
  return `<h2 style="font-size:14px;letter-spacing:.04em;text-transform:uppercase;color:#0B1F66;margin:24px 0 8px;">Atendimentos cobertos / sem cobrança</h2>
<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;">${body}</table>
<p style="font-size:12px;color:#6b7280;margin:6px 0 0;">Estes atendimentos não entram no total do período.</p>`;
}

export interface StatementLayout {
  brandName: string;
  greetingName?: string | null;
}

export function statementSubject(s: ClientStatement): string {
  return `Relatório financeiro — ${s.periodLabel}`;
}

/** Documento HTML do relatório — o MESMO no e-mail e na prévia interna. */
export function renderClientStatementHtml(
  s: ClientStatement,
  layout: StatementLayout,
): string {
  const greeting = layout.greetingName
    ? `<p style="margin:0 0 12px;">Olá, ${escapeHtml(layout.greetingName)}.</p>`
    : "";
  const summary = [
    ["Projetos", s.summary.projectsCents],
    ["Chamados", s.summary.ticketsCents],
    ["Outros", s.summary.otherCents],
  ]
    .map(
      ([label, cents]) =>
        `<tr><td style="${cell}">${label}</td><td style="${num}">${fmtStatementMoney(cents as number)}</td></tr>`,
    )
    .join("");
  const empty =
    !s.projects.length && !s.tickets.length
      ? `<p style="color:#6b7280;">Nenhum serviço cobrado neste período.</p>`
      : "";
  const inner = `${greeting}
<p style="margin:0 0 4px;">Segue o resumo dos serviços realizados no período.</p>
<p style="margin:0 0 16px;color:#374151;"><strong>Cliente:</strong> ${escapeHtml(s.clientName)}<br/><strong>Período:</strong> ${escapeHtml(s.periodLabel)}</p>
${empty}${section("Projetos", s.projects)}${section("Chamados", s.tickets)}${coveredSection(s.covered)}
<h2 style="font-size:14px;letter-spacing:.04em;text-transform:uppercase;color:#0B1F66;margin:24px 0 8px;">Resumo</h2>
<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;">${summary}
<tr><td style="padding:12px 10px;font-weight:bold;">Total do período</td><td style="padding:12px 10px;text-align:right;font-weight:bold;font-size:16px;white-space:nowrap;">${fmtStatementMoney(s.summary.totalCents)}</td></tr></table>`;
  return emailShell(
    `<p style="margin:6px 0 0;font-size:13px;opacity:.85;">${escapeHtml(layout.brandName)} · ${escapeHtml(s.periodLabel)}</p>`,
    "Relatório mensal",
    inner,
    "Relatório informativo dos serviços do período. A cobrança, quando houver, é enviada separadamente.",
  );
}

// ------------------------------------------------- fatura de várias competências

/**
 * Relatório de UMA fatura que cobre várias competências: cada competência
 * mantém o próprio bloco (atividades, horas, taxa e subtotal) e há um total
 * geral. A fonte é a MESMA de cada extrato individual — nada é recalculado —
 * e a política de confidencialidade é a mesma: só o que o extrato permite.
 */
export interface ConsolidatedStatement {
  clientName: string;
  periodLabel: string;
  parts: ClientStatement[];
  totalCents: number;
  /** Inconsistências críticas (soma dos blocos × total esperado). */
  issues: string[];
}

export function buildConsolidatedStatement(
  parts: ClientStatement[],
  expectedTotalCents: number,
): ConsolidatedStatement {
  const totalCents = parts.reduce((s, p) => s + p.summary.totalCents, 0);
  const issues = parts.flatMap((p) => p.issues);
  if (totalCents !== expectedTotalCents) {
    issues.push("A soma das competências não bate com o total da fatura.");
  }
  return {
    clientName: parts[0]?.clientName ?? "",
    periodLabel: parts.map((p) => p.periodLabel).join(" + "),
    parts,
    totalCents,
    issues,
  };
}

export function renderConsolidatedStatementHtml(
  c: ConsolidatedStatement,
  layout: StatementLayout,
): string {
  const greeting = layout.greetingName
    ? `<p style="margin:0 0 12px;">Olá, ${escapeHtml(layout.greetingName)}.</p>`
    : "";
  const blocks = c.parts
    .map(
      (
        p,
      ) => `<h2 style="font-size:16px;color:#0B1F66;margin:28px 0 4px;border-bottom:2px solid #0B1F66;padding-bottom:4px;">Competência: ${escapeHtml(p.periodLabel)}</h2>
${section("Projetos", p.projects)}${section("Chamados", p.tickets)}${coveredSection(p.covered)}
<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;margin-top:8px;"><tr><td style="padding:10px;font-weight:bold;">Subtotal — ${escapeHtml(p.periodLabel)}</td><td style="padding:10px;text-align:right;font-weight:bold;white-space:nowrap;">${fmtStatementMoney(p.summary.totalCents)}</td></tr></table>`,
    )
    .join("");
  const inner = `${greeting}
<p style="margin:0 0 4px;">Segue o resumo dos serviços realizados nas competências abaixo, cobradas em uma única fatura.</p>
<p style="margin:0 0 16px;color:#374151;"><strong>Cliente:</strong> ${escapeHtml(c.clientName)}<br/><strong>Competências:</strong> ${escapeHtml(c.periodLabel)}</p>
${blocks}
<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;margin-top:24px;"><tr><td style="padding:12px 10px;font-weight:bold;">Total da fatura</td><td style="padding:12px 10px;text-align:right;font-weight:bold;font-size:16px;white-space:nowrap;">${fmtStatementMoney(c.totalCents)}</td></tr></table>`;
  return emailShell(
    `<p style="margin:6px 0 0;font-size:13px;opacity:.85;">${escapeHtml(layout.brandName)} · ${escapeHtml(c.periodLabel)}</p>`,
    "Relatório de competências",
    inner,
    "Relatório informativo dos serviços do período. A cobrança, quando houver, é enviada separadamente.",
  );
}
