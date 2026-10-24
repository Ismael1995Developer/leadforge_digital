/**
 * E-mail do relatório (Fase C3) — HTML/texto a partir do snapshot. PURO.
 *
 * TODO valor que entra no HTML passa por `escapeHtml`: nome de projeto,
 * título de chamado, nome de colaborador e a mensagem digitada são dados de
 * usuário. O assunto perde quebras de linha (nunca vira cabeçalho extra).
 */

import { escapeHtml } from "@backend/lib/shared/html";
import type { ReportSnapshot, SnapshotSection } from "./snapshot";

const COLORS = ["#f97316", "#0ea5e9"];

export function reportEmailSubject(snapshot: ReportSnapshot): string {
  return `[${snapshot.spaceName}] Relatório ${snapshot.title} — ${snapshot.periodLabel}`
    .replace(/[\r\n]+/g, " ")
    .slice(0, 200);
}

function sectionHtml(section: SnapshotSection): string {
  if (section.type === "note") {
    return `<p style="margin:16px 0 0;font-size:12px;color:#64748b">${escapeHtml(section.text)}</p>`;
  }
  const title = `<h2 style="margin:24px 0 8px;font-size:15px;color:#0f172a">${escapeHtml(section.title)}</h2>`;

  if (section.type === "kpis") {
    const cells = section.items
      .map(
        (k) =>
          `<td style="padding:8px 10px;border:1px solid #e2e8f0;vertical-align:top;width:33%">` +
          `<div style="font-size:11px;color:#64748b">${escapeHtml(k.label)}</div>` +
          `<div style="font-size:16px;font-weight:700;color:#0f172a">${escapeHtml(k.value)}</div>` +
          (k.hint
            ? `<div style="font-size:11px;color:#94a3b8">${escapeHtml(k.hint)}</div>`
            : "") +
          `</td>`,
      )
      .reduce<string[]>((rows, cell, i) => {
        if (i % 3 === 0) rows.push("");
        rows[rows.length - 1] += cell;
        return rows;
      }, [])
      .map((r) => `<tr>${r}</tr>`)
      .join("");
    return `${title}<table role="presentation" style="border-collapse:collapse;width:100%">${cells}</table>`;
  }

  if (section.type === "bars") {
    if (section.rows.length === 0) {
      return `${title}<p style="font-size:12px;color:#94a3b8">Sem dados no período.</p>`;
    }
    const max = Math.max(1, ...section.rows.flatMap((r) => r.values));
    const legend = section.legend
      ? `<p style="margin:0 0 6px;font-size:11px;color:#64748b">${section.legend
          .map(
            (l, i) =>
              `<span style="display:inline-block;width:10px;height:10px;background:${COLORS[i % COLORS.length]};margin-right:4px"></span>${escapeHtml(l)}`,
          )
          .join(" &nbsp; ")}</p>`
      : "";
    const rows = section.rows
      .map((r) => {
        const bars = r.values
          .map(
            (v, i) =>
              `<div style="height:8px;margin:1px 0;background:${COLORS[i % COLORS.length]};width:${Math.max(
                v > 0 ? 1 : 0,
                Math.round((v / max) * 100),
              )}%"></div>`,
          )
          .join("");
        return (
          `<tr><td style="padding:3px 8px 3px 0;font-size:12px;color:#334155;width:35%">${escapeHtml(r.label)}</td>` +
          `<td style="padding:3px 0">${bars}</td>` +
          `<td style="padding:3px 0 3px 8px;font-size:12px;color:#0f172a;text-align:right;white-space:nowrap">${escapeHtml(r.display)}</td></tr>`
        );
      })
      .join("");
    return `${title}${legend}<table role="presentation" style="border-collapse:collapse;width:100%">${rows}</table>`;
  }

  if (section.rows.length === 0) {
    return `${title}<p style="font-size:12px;color:#94a3b8">Nenhum registro no período.</p>`;
  }
  const head = section.columns
    .map(
      (c) =>
        `<th style="text-align:left;padding:6px;border-bottom:2px solid #e2e8f0;font-size:11px;color:#64748b">${escapeHtml(c)}</th>`,
    )
    .join("");
  const body = section.rows
    .map(
      (r) =>
        `<tr>${r
          .map(
            (c) =>
              `<td style="padding:6px;border-bottom:1px solid #f1f5f9;font-size:12px;color:#0f172a">${escapeHtml(c)}</td>`,
          )
          .join("")}</tr>`,
    )
    .join("");
  const note = section.note
    ? `<p style="font-size:11px;color:#94a3b8">${escapeHtml(section.note)}</p>`
    : "";
  return `${title}<table style="border-collapse:collapse;width:100%"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>${note}`;
}

export function renderReportEmailHtml(
  snapshot: ReportSnapshot,
  opts: { senderName: string; message?: string; pdfAttached: boolean },
): string {
  const message = opts.message?.trim()
    ? `<div style="margin:16px 0;padding:12px;border-left:3px solid #f97316;background:#fff7ed;font-size:13px;color:#1e293b">` +
      `<div style="font-size:11px;color:#9a3412;margin-bottom:4px">Mensagem de ${escapeHtml(opts.senderName)}</div>` +
      escapeHtml(opts.message.trim()).replace(/\r?\n/g, "<br>") +
      `</div>`
    : "";
  const filters = snapshot.filterLabels.length
    ? ` · ${snapshot.filterLabels.map(escapeHtml).join(" · ")}`
    : "";
  return (
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:720px;margin:0 auto;padding:24px;background:#ffffff;color:#0f172a">` +
    `<div style="font-size:12px;color:#64748b">${escapeHtml(snapshot.spaceName)}</div>` +
    `<h1 style="margin:4px 0;font-size:22px">Relatório ${escapeHtml(snapshot.title)}</h1>` +
    `<div style="font-size:12px;color:#64748b">Período: ${escapeHtml(snapshot.periodLabel)}${filters}</div>` +
    `<div style="font-size:12px;color:#64748b">Gerado em ${escapeHtml(snapshot.generatedAtLabel)} por ${escapeHtml(opts.senderName)}</div>` +
    message +
    snapshot.sections.map(sectionHtml).join("") +
    `<p style="margin-top:24px;font-size:11px;color:#94a3b8">${
      opts.pdfAttached
        ? "O PDF deste relatório está em anexo."
        : "Relatório gerado pelo painel."
    }</p>` +
    `</div>`
  );
}

export function renderReportEmailText(
  snapshot: ReportSnapshot,
  opts: { senderName: string; message?: string },
): string {
  const lines = [
    `${snapshot.spaceName} — Relatório ${snapshot.title}`,
    `Período: ${snapshot.periodLabel}`,
    ...snapshot.filterLabels,
    `Gerado em ${snapshot.generatedAtLabel} por ${opts.senderName}`,
  ];
  if (opts.message?.trim()) lines.push("", opts.message.trim());
  for (const s of snapshot.sections) {
    lines.push("");
    if (s.type === "note") {
      lines.push(s.text);
      continue;
    }
    lines.push(s.title.toUpperCase());
    if (s.type === "kpis") {
      for (const k of s.items) lines.push(`- ${k.label}: ${k.value}`);
    } else if (s.type === "bars") {
      for (const r of s.rows) lines.push(`- ${r.label}: ${r.display}`);
    } else {
      lines.push(s.columns.join(" | "));
      for (const r of s.rows) lines.push(r.join(" | "));
      if (s.note) lines.push(s.note);
    }
  }
  return lines.join("\n");
}
