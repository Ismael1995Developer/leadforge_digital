/**
 * Shell HTML compartilhado para e-mails transacionais (navy/laranja, 600px).
 * Extraído do padrão de `lib/cobranca/emails.ts` e `lib/clientes/welcome-email.ts`.
 */

export const NAVY = "#0B1F66";
export const ORANGE = "#F2531B";

/**
 * Documento HTML completo com cabeçalho navy e corpo branco.
 * `headerHtml` — fragmento opcional abaixo do título (ex.: co-brand).
 */
export function emailShell(
  headerHtml: string,
  title: string,
  inner: string,
  footerNote = "Este é um e-mail automático. Em caso de dúvida, responda esta mensagem.",
): string {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/></head>
<body style="margin:0;font-family:Arial,Helvetica,sans-serif;background:#f4f5f7;color:#1a1a1a;">
  <div style="max-width:600px;margin:0 auto;padding:24px;">
    <div style="background:${NAVY};color:#fff;padding:24px;border-radius:12px 12px 0 0;">
      <h1 style="margin:0;font-size:20px;">${title}</h1>
      ${headerHtml}
    </div>
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      ${inner}
    </div>
    <p style="text-align:center;font-size:11px;color:#9ca3af;margin-top:16px;">
      ${footerNote}
    </p>
  </div>
</body></html>`;
}

/** Botão de ação primário (laranja institucional). */
export function emailButton(href: string, label: string): string {
  return `<div style="text-align:center;margin:24px 0;">
      <a href="${href}" style="display:inline-block;background:${ORANGE};color:#fff;text-decoration:none;font-weight:bold;font-size:15px;padding:14px 32px;border-radius:8px;">${label}</a>
    </div>`;
}

/** Linha de tabela informativa (rótulo + valor). */
export function emailInfoRow(label: string, value: string): string {
  return `<tr><td style="padding:10px 12px;font-weight:bold;color:#555;width:140px;">${label}</td><td style="padding:10px 12px;color:#111;">${value}</td></tr>`;
}

/** Tabela das linhas de `emailInfoRow`. */
export function emailInfoTable(rows: string): string {
  return `<table role="presentation" width="100%" style="width:100%;border-collapse:collapse;font-size:14px;background:#f8fafc;border-radius:8px;margin:0 0 16px;">${rows}</table>`;
}

/** Título de seção — texto real (h2), não depende de cor para ser lido. */
export function emailSectionTitle(text: string): string {
  return `<h2 style="margin:28px 0 10px;font-size:13px;line-height:1.4;letter-spacing:.06em;text-transform:uppercase;color:${NAVY};border-bottom:1px solid #e5e7eb;padding-bottom:6px;">${text}</h2>`;
}

/**
 * Bloco com borda. `highlight` = destaque institucional (laranja), para o
 * dado que o leitor precisa ver primeiro.
 */
export function emailCard(
  inner: string,
  tone: "neutral" | "highlight" = "neutral",
): string {
  const style =
    tone === "highlight"
      ? `border:2px solid ${ORANGE};background:#fff7f3;`
      : "border:1px solid #e5e7eb;background:#f8fafc;";
  return `<table role="presentation" width="100%" style="width:100%;border-collapse:separate;border-radius:10px;${style}margin:0 0 16px;"><tr><td style="padding:16px 18px;font-size:14px;line-height:1.55;color:#1f2937;">${inner}</td></tr></table>`;
}
