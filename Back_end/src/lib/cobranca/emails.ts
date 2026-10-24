/**
 * Template do e-mail de cobrança enviado ao cliente com o link de pagamento
 * (Pix / boleto / cartão). Mesmo estilo branded do lib/intake/*-emails.ts
 * (shell navy/laranja), com o nome do negócio (espaço) que está cobrando.
 *
 * Etapa 10: o CODE_RENDERER permanece autoritativo; override edita só o
 * fragmento de conteúdo via `wrapBillingChargeIssuedEmailFragment`.
 */

import { coBrandHeaderHtml } from "@backend/lib/marca/co-brand";

const NAVY = "#0B1F66";
const ORANGE = "#F2531B";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export type ChargeEmailBranding = {
  brandName: string;
  /** URL do logo do Space (em destaque) — `null`/omitido = sem logo salvo. */
  spaceLogoUrl?: string | null;
  clientName: string | null;
  /** URL do logo do cliente (selo secundário "em parceria com"). */
  clientLogoUrl?: string | null;
};

export type ChargeEmailContent = {
  description: string;
  amount: number;
  dueDate: string; // dd/mm/aaaa
  link: string;
  /**
   * Cobrança inicial de uma proposta aceita (FIX.12): o e-mail confirma o
   * aceite e explica o motivo da cobrança. Mesmo link e mesma fatura.
   */
  initialCharge?: boolean;
};

export type ChargeEmailParams = ChargeEmailBranding & ChargeEmailContent;

/** Valor monetário formatado (pt-BR) — mesmo formato do subject/corpo legados. */
export function formatChargeAmount(amount: number): string {
  return brl.format(amount);
}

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
      Este é um e-mail automático de cobrança. Em caso de dúvida, responda esta mensagem.
    </p>
  </div>
</body></html>`;
}

/**
 * Fragmento de conteúdo do CODE_RENDERER (sem shell/header/rodapé).
 * Paridade com o corpo histórico de `chargeEmail`.
 */
export function chargeEmailBodyFragment(
  params: ChargeEmailContent & {
    clientName: string | null;
  },
): string {
  const { clientName, description, amount, dueDate, link, initialCharge } =
    params;
  const greeting = clientName ? `Olá, <strong>${clientName}</strong>!` : "Olá!";
  const intro = initialCharge
    ? `Recebemos o aceite da sua proposta, obrigado! O primeiro passo é a cobrança inicial referente a <strong>${description}</strong>. Você pode pagar`
    : `Segue a cobrança referente a <strong>${description}</strong>. Você pode pagar`;
  return `
    <p style="font-size:15px;">${greeting}</p>
    <p style="font-size:14px;line-height:1.6;">
      ${intro}
      com <strong>Pix, boleto ou cartão</strong> de forma rápida e segura pelo botão abaixo.
    </p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;background:#fafafa;border-radius:8px;margin:16px 0;">
      <tr><td style="padding:10px 12px;font-weight:bold;color:#555;width:140px;">Valor</td><td style="padding:10px 12px;color:#111;font-size:18px;"><strong>${brl.format(amount)}</strong></td></tr>
      <tr><td style="padding:10px 12px;font-weight:bold;color:#555;">Vencimento</td><td style="padding:10px 12px;color:#111;">${dueDate}</td></tr>
    </table>
    <div style="text-align:center;margin:24px 0;">
      <a href="${link}" style="display:inline-block;background:${ORANGE};color:#fff;text-decoration:none;font-weight:bold;font-size:15px;padding:14px 32px;border-radius:8px;">Pagar agora</a>
    </div>
    <p style="font-size:12px;color:#888;line-height:1.6;">
      Se o botão não funcionar, copie e cole este link no navegador:<br/>
      <a href="${link}" style="color:${NAVY};word-break:break-all;">${link}</a>
    </p>`;
}

/**
 * Layout/base institucional de `billing.charge_issued`.
 * Override STRING_TEMPLATE edita só o fragmento; branding fica no código.
 */
export function wrapBillingChargeIssuedEmailFragment(
  branding: ChargeEmailBranding,
  contentHtml: string,
): string {
  const headerHtml = coBrandHeaderHtml({
    spaceName: branding.brandName,
    spaceLogoUrl: branding.spaceLogoUrl ?? null,
    clientName: branding.clientName,
    clientLogoUrl: branding.clientLogoUrl ?? null,
  });
  return shell(headerHtml, "Cobrança disponível para pagamento", contentHtml);
}

export function chargeEmailSubject(params: {
  description: string;
  amount: number;
}): string {
  return `Cobrança — ${params.description} (${brl.format(params.amount)})`;
}

export function chargeEmail(params: ChargeEmailParams): {
  subject: string;
  html: string;
} {
  const fragment = chargeEmailBodyFragment({
    clientName: params.clientName,
    description: params.description,
    amount: params.amount,
    dueDate: params.dueDate,
    link: params.link,
    initialCharge: params.initialCharge,
  });
  return {
    subject: chargeEmailSubject(params),
    html: wrapBillingChargeIssuedEmailFragment(params, fragment),
  };
}
