/**
 * Feature-076.5 — e-mail com o código do cadastro social.
 *
 * Só CÓDIGO, sem link: a conta ainda não existe (nasce depois do código) e o
 * código só vale no navegador que começou o cadastro (ticket + vínculo). Mesmo
 * visual do e-mail de confirmação da 074 (tema do produto). Nunca lança:
 * falha vira `false`.
 */

import {
  brandedEmailShell,
  brandedParagraph,
  type EmailTheme,
} from "@backend/lib/email/layout/branded-shell";
import { sendEmail } from "@backend/lib/email/sender";
import { authorizedEmailOrigin } from "@backend/lib/public-origin";
import { productEmailTheme } from "@backend/lib/saas-billing/email-theme";
import { signupBrand } from "@backend/lib/saas-signup/products";
import { escapeHtml } from "@backend/lib/shared/html";

export function socialSignupCodeSubject(productKey: string): string {
  return `Seu código de cadastro — ${signupBrand(productKey)}`;
}

export function socialSignupCodeText(code: string, brand: string): string {
  return [
    `Seu código para concluir o cadastro no ${brand}: ${code}`,
    "",
    "Digite o código na mesma tela em que você começou. Ele vale por 30 minutos e só funciona nesse navegador.",
    "",
    "Se você não pediu este cadastro, ignore esta mensagem: nenhuma conta foi criada.",
  ].join("\n");
}

export function socialSignupCodeHtml(
  code: string,
  brand: string,
  theme: EmailTheme | null,
): string {
  const safeCode = escapeHtml(code);
  if (!theme) {
    return `<p>Seu código para concluir o cadastro no ${escapeHtml(brand)}:</p><p><strong style="font-size:22px;letter-spacing:4px">${safeCode}</strong></p><p>Digite o código na mesma tela em que você começou. Ele vale por 30 minutos e só funciona nesse navegador.</p><p>Se você não pediu este cadastro, ignore esta mensagem: nenhuma conta foi criada.</p>`;
  }
  const codeBlock = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;margin:8px 0 20px;border-collapse:separate;border:1px dashed ${theme.accent};border-radius:12px;background:${theme.accentSoft};"><tr><td align="center" style="padding:20px 16px;">
        <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${theme.accentText};">Seu código de cadastro</p>
        <p style="margin:0;font-size:32px;font-weight:700;letter-spacing:8px;color:${theme.primary};font-family:'Courier New',monospace;">${safeCode}</p>
        <p style="margin:8px 0 0;font-size:12px;color:${theme.muted};">Vale por 30 minutos, só no navegador em que você começou.</p>
      </td></tr></table>`;
  return brandedEmailShell(theme, {
    preheader: `Seu código de cadastro: ${code}`,
    title: "Conclua seu cadastro",
    inner: [
      brandedParagraph(
        escapeHtml(
          `Falta pouco para começar no ${brand}. Digite este código na tela do cadastro:`,
        ),
      ),
      codeBlock,
    ].join(""),
    footerNote:
      "Se você não pediu este cadastro, ignore esta mensagem: nenhuma conta foi criada.",
  });
}

export async function sendSocialSignupCodeEmail(
  to: string,
  code: string,
  productKey: string,
): Promise<boolean> {
  try {
    const base = authorizedEmailOrigin();
    if (!base) return false;
    const brand = signupBrand(productKey);
    const result = await sendEmail({
      to,
      subject: socialSignupCodeSubject(productKey),
      html: socialSignupCodeHtml(
        code,
        brand,
        productEmailTheme(productKey, base),
      ),
      text: socialSignupCodeText(code, brand),
      senderProfile: "NO_REPLY",
    });
    return Boolean((result as { success?: boolean }).success ?? true);
  } catch {
    return false;
  }
}
