/**
 * Relatório de arquivamento (retenção) — HTML PURO, sem dependências de runtime.
 * Gerado quando cards concluídos passam da retenção: lista o que foi arquivado
 * e apagado, vira corpo do e-mail e fica salvo na aba "Arquivos".
 */

export interface ArchivedItem {
  /** Título/identificação do card. */
  label: string;
  /** Linha secundária (cliente, concessionária, etc.). */
  sub?: string;
  /** Data de conclusão (ISO) — base da retenção. */
  date: string;
}

export interface RetentionReportMeta {
  /** Nome do espaço de origem. */
  spaceName: string;
  /** Rótulo do que foi arquivado (ex.: "tarefas", "projetos"). */
  itemKindLabel: string;
  /** Data de corte (ISO): concluídos antes disso entraram no arquivamento. */
  cutoffISO: string;
  /** Quando o relatório foi gerado (ISO). */
  generatedISO: string;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmt(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR");
}

export function retentionTitle(meta: RetentionReportMeta): string {
  return `Arquivamento de ${meta.itemKindLabel} concluídas — ${meta.spaceName} (${fmt(
    meta.generatedISO,
  )})`;
}

export function retentionSubject(
  meta: RetentionReportMeta,
  count: number,
): string {
  return `[${meta.spaceName}] Arquivamento automático — ${count} ${meta.itemKindLabel} (${fmt(
    meta.generatedISO,
  )})`;
}

export function renderRetentionText(
  items: ArchivedItem[],
  meta: RetentionReportMeta,
): string {
  const lines = [
    retentionTitle(meta),
    `Corte: concluídos antes de ${fmt(meta.cutoffISO)}.`,
    `Total arquivado e removido do sistema: ${items.length}.`,
    "",
  ];
  for (const it of items) {
    lines.push(
      `- ${it.label}${it.sub ? ` (${it.sub})` : ""} — concluído em ${fmt(it.date)}`,
    );
  }
  return lines.join("\n");
}

export function renderRetentionHtml(
  items: ArchivedItem[],
  meta: RetentionReportMeta,
): string {
  const rows = items.length
    ? items
        .map(
          (it) => `
        <tr>
          <td style="padding:8px 6px;border-top:1px solid #f1f5f9;color:#111827;">${esc(it.label)}</td>
          <td style="padding:8px 6px;border-top:1px solid #f1f5f9;color:#6b7280;">${esc(it.sub ?? "—")}</td>
          <td style="padding:8px 6px;border-top:1px solid #f1f5f9;text-align:right;color:#6b7280;white-space:nowrap;">${fmt(it.date)}</td>
        </tr>`,
        )
        .join("")
    : `<tr><td colspan="3" style="padding:16px;text-align:center;color:#9ca3af;">Nada a arquivar.</td></tr>`;

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(retentionTitle(meta))}</title></head>
<body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#111827;">
  <div style="max-width:680px;margin:0 auto;padding:24px;">
    <div style="background:linear-gradient(135deg,#0b1f66,#1fa9e6);color:#fff;padding:22px 24px;border-radius:12px 12px 0 0;">
      <div style="font-size:11px;text-transform:uppercase;letter-spacing:1px;opacity:.85;">Arquivamento automático · LeadForge OS</div>
      <h1 style="margin:6px 0 0;font-size:20px;">${esc(meta.spaceName)}</h1>
      <p style="margin:6px 0 0;font-size:13px;opacity:.95;">Concluídos antes de ${fmt(meta.cutoffISO)} · ${items.length} ${esc(meta.itemKindLabel)}</p>
    </div>
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      <p style="margin:0 0 16px;color:#374151;font-size:14px;">
        Os itens abaixo ficaram concluídos por mais de 30 dias e foram
        <strong>arquivados e removidos do sistema</strong>. Itens com anexos ou
        documentos foram preservados.
      </p>
      <table role="presentation" width="100%" style="border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:#9ca3af;">
            <th style="text-align:left;padding:4px 6px;">Item</th>
            <th style="text-align:left;padding:4px 6px;">Detalhe</th>
            <th style="text-align:right;padding:4px 6px;">Concluído</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="margin:24px 0 0;font-size:11px;color:#9ca3af;text-align:center;">
        Gerado automaticamente pelo LeadForge OS · leadforgedigital.com.br
      </p>
    </div>
  </div>
</body>
</html>`;
}
