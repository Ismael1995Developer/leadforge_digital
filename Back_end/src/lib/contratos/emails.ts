/**
 * Template do e-mail de contrato enviado ao cliente com o link de assinatura.
 * Mesmo shell branded do e-mail de cobrança (lib/cobranca/emails.ts).
 */

import { coBrandHeaderHtml } from "@backend/lib/marca/co-brand";

const NAVY = "#0B1F66";
const ORANGE = "#F2531B";

function shell(headerHtml: string, title: string, inner: string): string {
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
      Este é um e-mail automático. Em caso de dúvida, responda esta mensagem.
    </p>
  </div>
</body></html>`;
}

export function contractEmail(params: {
  brandName: string;
  /** URL do logo do Space (em destaque) — `null`/omitido = sem logo salvo. */
  spaceLogoUrl?: string | null;
  clientName: string | null;
  /** URL do logo do cliente (selo secundário "em parceria com"). */
  clientLogoUrl?: string | null;
  title: string;
  /** Prazo para assinar, já formatado (dd/mm/aaaa hh:mm). `null` = sem prazo. */
  deadline: string | null;
  link: string;
  /** Reenvio do mesmo contrato — muda só o tom da abertura. */
  resend?: boolean;
}): { subject: string; html: string } {
  const {
    brandName,
    spaceLogoUrl = null,
    clientName,
    clientLogoUrl = null,
    title,
    deadline,
    link,
    resend,
  } = params;
  const greeting = clientName ? `Olá, <strong>${clientName}</strong>!` : "Olá!";
  const intro = resend
    ? `Reenviando o contrato de <strong>${title}</strong> para assinatura.`
    : `Seu contrato de <strong>${title}</strong> está pronto para assinatura.`;
  const deadlineBlock = deadline
    ? `<table style="width:100%;border-collapse:collapse;font-size:14px;background:#fff7ed;border-radius:8px;margin:16px 0;">
      <tr><td style="padding:10px 12px;font-weight:bold;color:#9a3412;width:140px;">Prazo</td><td style="padding:10px 12px;color:#9a3412;">Assine até <strong>${deadline}</strong></td></tr>
    </table>`
    : "";
  const inner = `
    <p style="font-size:15px;">${greeting}</p>
    <p style="font-size:14px;line-height:1.6;">
      ${intro} Leia o documento e assine digitalmente pelo botão abaixo.
    </p>
    ${deadlineBlock}
    <div style="text-align:center;margin:24px 0;">
      <a href="${link}" style="display:inline-block;background:${ORANGE};color:#fff;text-decoration:none;font-weight:bold;font-size:15px;padding:14px 32px;border-radius:8px;">Ler e assinar</a>
    </div>
    <p style="font-size:12px;color:#888;line-height:1.6;">
      Se o botão não funcionar, copie e cole este link no navegador:<br/>
      <a href="${link}" style="color:${NAVY};word-break:break-all;">${link}</a>
    </p>
    <p style="font-size:12px;color:#888;line-height:1.6;">
      Nenhuma cobrança é emitida antes da sua assinatura.
    </p>`;
  const headerHtml = coBrandHeaderHtml({
    spaceName: brandName,
    spaceLogoUrl,
    clientName,
    clientLogoUrl,
  });
  return {
    subject: resend
      ? `Reenvio: contrato ${title} — assinatura pendente`
      : `Contrato ${title} — pronto para assinatura`,
    html: shell(headerHtml, "Contrato para assinatura", inner),
  };
}
