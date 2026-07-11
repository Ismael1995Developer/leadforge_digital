/**
 * Relatório de Jornada de Trabalho — gerador de HTML PURO (sem dependências de
 * runtime), reutilizado pelo servidor (e-mail) e pelo cliente (download/impressão).
 * Recebe o JornadaDTO já calculado + metadados do período e devolve o HTML.
 */

import { fmtDuration } from "@/lib/tarefas/time";
import { EXECUTOR_LABELS, type Executor } from "@/lib/tarefas/types";
import type { JornadaDTO } from "./types";

export interface ReportMeta {
  /** Nome de quem é a jornada (ou "Equipe" quando consolidado). */
  personName: string;
  /** Rótulo do tipo de relatório (Semanal / Mensal / Período). */
  kindLabel: string;
}

/** Escapa texto para inserção segura em HTML. */
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** "2026-06-29" → "29/06/2026". */
function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

/** Decide o tipo de relatório a partir do tamanho do intervalo (dias). */
export function inferReportKind(from: string, to: string): string {
  const days =
    Math.round(
      (new Date(`${to}T00:00:00`).getTime() -
        new Date(`${from}T00:00:00`).getTime()) /
        86_400_000,
    ) + 1;
  if (days <= 1) return "Diário";
  if (days <= 7) return "Semanal";
  if (days <= 31) return "Mensal";
  return "Período";
}

/** Assunto sugerido para o e-mail do relatório. */
export function reportSubject(dto: JornadaDTO, meta: ReportMeta): string {
  return `Relatório ${meta.kindLabel} de Jornada — ${meta.personName} (${fmtDate(
    dto.from,
  )} a ${fmtDate(dto.to)})`;
}

/** Versão texto puro (fallback para clientes sem HTML). */
export function renderJornadaReportText(
  dto: JornadaDTO,
  meta: ReportMeta,
): string {
  const lines: string[] = [];
  lines.push(`Relatório ${meta.kindLabel} de Jornada de Trabalho`);
  lines.push(`${meta.personName} · ${fmtDate(dto.from)} a ${fmtDate(dto.to)}`);
  lines.push("");
  lines.push(`Jornada humana: ${fmtDuration(dto.humanSeconds)}`);
  lines.push(`Trabalho assistido: ${fmtDuration(dto.assistedSeconds)}`);
  lines.push(`Total executado: ${fmtDuration(dto.totalSeconds)}`);
  lines.push(`Dias trabalhados: ${dto.daysWithWork}`);
  lines.push(`Sessões: ${dto.sessionCount}`);
  lines.push("");
  lines.push("Por tarefa:");
  for (const t of dto.byTask) {
    lines.push(`- ${t.title}: ${fmtDuration(t.seconds)}`);
  }
  return lines.join("\n");
}

export function renderJornadaReportHtml(
  dto: JornadaDTO,
  meta: ReportMeta,
): string {
  const avgPerDay =
    dto.daysWithWork > 0 ? Math.round(dto.humanSeconds / dto.daysWithWork) : 0;

  const adherence =
    dto.estimatedSeconds > 0
      ? Math.round((dto.totalSeconds / dto.estimatedSeconds) * 100)
      : null;

  const kpi = (label: string, value: string, hint = "") => `
    <td style="padding:14px 16px;border:1px solid #e5e7eb;border-radius:10px;background:#fafafa;vertical-align:top;">
      <div style="font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:#6b7280;">${esc(label)}</div>
      <div style="font-size:20px;font-weight:700;color:#0f172a;margin-top:4px;">${esc(value)}</div>
      ${hint ? `<div style="font-size:11px;color:#9ca3af;margin-top:2px;">${esc(hint)}</div>` : ""}
    </td>`;

  const execRows = dto.byExecutor
    .filter((r) => r.seconds > 0)
    .map((r) => {
      const pct =
        dto.totalSeconds > 0
          ? Math.round((r.seconds / dto.totalSeconds) * 100)
          : 0;
      return `
      <tr>
        <td style="padding:6px 0;color:#374151;">${esc(EXECUTOR_LABELS[r.executor as Executor])}</td>
        <td style="padding:6px 0;text-align:right;color:#111827;font-weight:600;">${esc(fmtDuration(r.seconds))}</td>
        <td style="padding:6px 0;text-align:right;color:#9ca3af;width:48px;">${pct}%</td>
      </tr>`;
    })
    .join("");

  const taskRows = dto.byTask.length
    ? dto.byTask
        .map((t) => {
          const est = (t.estimatedMinutes ?? 0) * 60;
          const dev = est > 0 ? t.seconds - est : null;
          const devTxt =
            dev == null
              ? "—"
              : `${dev > 0 ? "+" : "−"}${fmtDuration(Math.abs(dev))}`;
          const devColor =
            dev == null ? "#9ca3af" : dev > 0 ? "#dc2626" : "#059669";
          return `
        <tr>
          <td style="padding:8px 6px;border-top:1px solid #f1f5f9;color:#111827;">${esc(t.title)}</td>
          <td style="padding:8px 6px;border-top:1px solid #f1f5f9;text-align:right;color:#6b7280;">${est > 0 ? esc(fmtDuration(est)) : "—"}</td>
          <td style="padding:8px 6px;border-top:1px solid #f1f5f9;text-align:right;color:#111827;font-weight:600;">${esc(fmtDuration(t.seconds))}</td>
          <td style="padding:8px 6px;border-top:1px solid #f1f5f9;text-align:right;color:${devColor};">${esc(devTxt)}</td>
        </tr>`;
        })
        .join("")
    : `<tr><td colspan="4" style="padding:16px;text-align:center;color:#9ca3af;">Nenhuma tarefa com tempo no período.</td></tr>`;

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(reportSubject(dto, meta))}</title></head>
<body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#111827;">
  <div style="max-width:680px;margin:0 auto;padding:24px;">
    <div style="background:linear-gradient(135deg,#f97316,#fb923c);color:#fff;padding:24px;border-radius:12px 12px 0 0;">
      <div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;opacity:.9;">Relatório ${esc(meta.kindLabel)} · LeadForge OS</div>
      <h1 style="margin:6px 0 0;font-size:22px;">Jornada de Trabalho</h1>
      <p style="margin:6px 0 0;font-size:14px;opacity:.95;">${esc(meta.personName)} · ${fmtDate(dto.from)} a ${fmtDate(dto.to)}</p>
    </div>

    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      <table role="presentation" width="100%" cellspacing="8" cellpadding="0" style="border-collapse:separate;margin-bottom:8px;">
        <tr>
          ${kpi("Jornada humana", fmtDuration(dto.humanSeconds), dto.daysWithWork > 0 ? `${fmtDuration(avgPerDay)}/dia · ${dto.daysWithWork} dia(s)` : "")}
          ${kpi("Trabalho assistido", fmtDuration(dto.assistedSeconds), "IA + sistema + monitoramento")}
        </tr>
        <tr>
          ${kpi("Total executado", fmtDuration(dto.totalSeconds), `${dto.sessionCount} sessão(ões)`)}
          ${kpi("Estimado × executado", adherence == null ? "—" : `${adherence}%`, dto.estimatedSeconds > 0 ? `estimado ${fmtDuration(dto.estimatedSeconds)}` : "sem estimativas")}
        </tr>
      </table>

      <h2 style="font-size:14px;color:#0f172a;margin:24px 0 8px;">Quem executou</h2>
      <table role="presentation" width="100%" style="border-collapse:collapse;font-size:13px;">${execRows || `<tr><td style="color:#9ca3af;padding:8px 0;">Sem tempo registrado.</td></tr>`}</table>

      <h2 style="font-size:14px;color:#0f172a;margin:24px 0 8px;">Por tarefa (${dto.taskCount})</h2>
      <table role="presentation" width="100%" style="border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:#9ca3af;text-align:right;">
            <th style="text-align:left;padding:4px 6px;">Tarefa</th>
            <th style="padding:4px 6px;">Estimado</th>
            <th style="padding:4px 6px;">Executado</th>
            <th style="padding:4px 6px;">Desvio</th>
          </tr>
        </thead>
        <tbody>${taskRows}</tbody>
      </table>

      <p style="margin:28px 0 0;font-size:11px;color:#9ca3af;text-align:center;">
        Gerado automaticamente pelo LeadForge OS · leadforgedigital.com.br
      </p>
    </div>
  </div>
</body>
</html>`;
}
