/**
 * Template do e-mail de proposta enviado ao cliente com o link público.
 * Mesmo shell branded de `contratos/emails.ts`/`cobranca/emails.ts`, mas
 * — diferente dos dois — escapa todo campo dinâmico e nunca deixa `\r`/`\n`
 * chegar ao assunto (achado de segurança da auditoria do PR 7: os outros
 * dois interpolam cru; não é escopo corrigi-los aqui, só não repetir aqui).
 *
 * Nunca inclui CPF/CNPJ, endereço, margem/custo ou `calculationSnapshot` —
 * só os campos comerciais que já aparecem pro cliente na própria proposta.
 */

import { escapeHtml } from "@backend/lib/shared/html";
import { brl, fmtDate } from "@backend/lib/financeiro/format";
import { coBrandHeaderHtml } from "@backend/lib/marca/co-brand";

const NAVY = "#0B1F66";
const ORANGE = "#F2531B";

/** Nunca deixa quebra de linha chegar a um header de e-mail (assunto). */
function stripCRLF(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function shell(headerHtml: string, title: string, inner: string): string {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/></head>
<body style="margin:0;font-family:Arial,Helvetica,sans-serif;background:#f4f5f7;color:#1a1a1a;">
  <div style="max-width:600px;margin:0 auto;padding:24px;">
    <div style="background:${NAVY};color:#fff;padding:24px;border-radius:12px 12px 0 0;">
      <h1 style="margin:0;font-size:20px;">${escapeHtml(title)}</h1>
      ${headerHtml}
    </div>
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      ${inner}
    </div>
    <p style="text-align:center;font-size:11px;color:#9ca3af;margin-top:16px;">
      Este é um e-mail automático. Em caso de dúvida, responda esta mensagem.
    </p>
  </div>
</body></html>`;
}

export function proposalEmail(params: {
  brandName: string;
  /** URL do logo do Space (em destaque) — `null`/omitido = sem logo salvo. */
  spaceLogoUrl?: string | null;
  clientName: string | null;
  /** URL do logo do cliente (selo secundário "em parceria com"). */
  clientLogoUrl?: string | null;
  title: string;
  total: number;
  /** ISO — `null` = sem validade definida. */
  validUntil: string | null;
  link: string;
  /** Reenvio da mesma proposta — muda só o tom da abertura/assunto. */
  resend?: boolean;
}): { subject: string; html: string } {
  const {
    brandName,
    spaceLogoUrl = null,
    clientName,
    clientLogoUrl = null,
    title,
    total,
    validUntil,
    link,
    resend,
  } = params;
  const safeTitle = escapeHtml(title);
  const safeClientName = clientName ? escapeHtml(clientName) : null;
  const greeting = safeClientName
    ? `Olá, <strong>${safeClientName}</strong>!`
    : "Olá!";
  const intro = resend
    ? `Reenviando a proposta comercial de <strong>${safeTitle}</strong>.`
    : `Sua proposta comercial de <strong>${safeTitle}</strong> está pronta.`;
  const validUntilBlock = validUntil
    ? `<table style="width:100%;border-collapse:collapse;font-size:14px;background:#fff7ed;border-radius:8px;margin:16px 0;">
      <tr><td style="padding:10px 12px;font-weight:bold;color:#9a3412;width:140px;">Validade</td><td style="padding:10px 12px;color:#9a3412;">Válida até <strong>${fmtDate(validUntil)}</strong></td></tr>
    </table>`
    : "";
  const inner = `
    <p style="font-size:15px;">${greeting}</p>
    <p style="font-size:14px;line-height:1.6;">
      ${intro} Confira os detalhes e o valor pelo botão abaixo.
    </p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;background:#f0fdf4;border-radius:8px;margin:16px 0;">
      <tr><td style="padding:10px 12px;font-weight:bold;color:#166534;width:140px;">Valor total</td><td style="padding:10px 12px;color:#166534;font-weight:bold;">${brl.format(total)}</td></tr>
    </table>
    ${validUntilBlock}
    <div style="text-align:center;margin:24px 0;">
      <a href="${link}" style="display:inline-block;background:${ORANGE};color:#fff;text-decoration:none;font-weight:bold;font-size:15px;padding:14px 32px;border-radius:8px;">Ver proposta</a>
    </div>
    <p style="font-size:12px;color:#888;line-height:1.6;">
      Se o botão não funcionar, copie e cole este link no navegador:<br/>
      <a href="${link}" style="color:${NAVY};word-break:break-all;">${link}</a>
    </p>
    <p style="font-size:12px;color:#888;line-height:1.6;">
      Este link é individual — não compartilhe com terceiros.
    </p>`;
  const subject = stripCRLF(
    resend
      ? `Reenvio: proposta comercial — ${title}`
      : `Proposta comercial — ${title}`,
  );
  const headerHtml = coBrandHeaderHtml({
    spaceName: brandName,
    spaceLogoUrl,
    clientName,
    clientLogoUrl,
  });
  return {
    subject,
    html: shell(headerHtml, "Proposta comercial", inner),
  };
}
