/**
 * CODE_RENDERER de `billing.payment_confirmed` — recibo sem link de pagamento.
 */

import { coBrandHeaderHtml } from "@backend/lib/marca/co-brand";
import { formatChargeAmount } from "@backend/lib/cobranca/emails";

const NAVY = "#0B1F66";
const GREEN = "#059669";

export type PaymentConfirmedEmailBranding = {
  brandName: string;
  spaceLogoUrl?: string | null;
  clientName: string | null;
  clientLogoUrl?: string | null;
};

export type PaymentConfirmedEmailContent = {
  description: string;
  amount: number;
  dueDate: string;
  paymentDate: string;
};

export type PaymentConfirmedEmailParams = PaymentConfirmedEmailBranding &
  PaymentConfirmedEmailContent;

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
      Este é um comprovante automático de pagamento. Guarde este e-mail para seus registros.
    </p>
  </div>
</body></html>`;
}

export function paymentConfirmedEmailBodyFragment(
  params: PaymentConfirmedEmailContent & { clientName: string | null },
): string {
  const { clientName, description, amount, dueDate, paymentDate } = params;
  const greeting = clientName ? `Olá, <strong>${clientName}</strong>!` : "Olá!";
  return `
    <p style="font-size:15px;">${greeting}</p>
    <p style="font-size:14px;line-height:1.6;">
      Confirmamos o recebimento do pagamento referente a
      <strong>${description}</strong>. Este e-mail serve como comprovante.
    </p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;background:#fafafa;border-radius:8px;margin:16px 0;">
      <tr><td style="padding:10px 12px;font-weight:bold;color:#555;width:140px;">Valor pago</td><td style="padding:10px 12px;color:#111;font-size:18px;"><strong>${formatChargeAmount(amount)}</strong></td></tr>
      <tr><td style="padding:10px 12px;font-weight:bold;color:#555;">Vencimento</td><td style="padding:10px 12px;color:#111;">${dueDate}</td></tr>
      <tr><td style="padding:10px 12px;font-weight:bold;color:#555;">Data do pagamento</td><td style="padding:10px 12px;color:#111;"><span style="color:${GREEN};font-weight:bold;">${paymentDate}</span></td></tr>
    </table>
    <p style="font-size:14px;line-height:1.6;">
      Obrigado pela confiança. Em caso de dúvida sobre este pagamento, responda esta mensagem.
    </p>`;
}

export function wrapPaymentConfirmedEmailFragment(
  branding: PaymentConfirmedEmailBranding,
  contentHtml: string,
): string {
  const headerHtml = coBrandHeaderHtml({
    spaceName: branding.brandName,
    spaceLogoUrl: branding.spaceLogoUrl ?? null,
    clientName: branding.clientName,
    clientLogoUrl: branding.clientLogoUrl ?? null,
  });
  return shell(headerHtml, "Pagamento confirmado", contentHtml);
}

export function paymentConfirmedEmailSubject(params: {
  description: string;
  amount: number;
}): string {
  return `Pagamento confirmado — ${params.description} (${formatChargeAmount(params.amount)})`;
}

export function paymentConfirmedEmail(params: PaymentConfirmedEmailParams): {
  subject: string;
  html: string;
} {
  const fragment = paymentConfirmedEmailBodyFragment({
    clientName: params.clientName,
    description: params.description,
    amount: params.amount,
    dueDate: params.dueDate,
    paymentDate: params.paymentDate,
  });
  return {
    subject: paymentConfirmedEmailSubject(params),
    html: wrapPaymentConfirmedEmailFragment(params, fragment),
  };
}
