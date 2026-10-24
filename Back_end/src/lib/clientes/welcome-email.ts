/**
 * CODE_RENDERER de `client.welcome` — e-mail de boas-vindas na primeira
 * ativação comercial (LEAD|NEGOTIATION → ACTIVE). Sem token, cobrança ou senha.
 */

import { coBrandHeaderHtml } from "@backend/lib/marca/co-brand";
import { escapeHtml } from "@backend/lib/shared/html";

const NAVY = "#0B1F66";

export type WelcomeEmailBranding = {
  brandName: string;
  spaceLogoUrl?: string | null;
  clientCompanyName: string | null;
  clientContactName: string | null;
  clientLogoUrl?: string | null;
};

export type WelcomeEmailParams = WelcomeEmailBranding;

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
      Em caso de dúvida, responda esta mensagem — nossa equipe terá prazer em ajudar.
    </p>
  </div>
</body></html>`;
}

/** Fragmento de conteúdo (sem shell) — override STRING_TEMPLATE reutiliza o wrap. */
export function welcomeEmailBodyFragment(params: {
  clientCompanyName: string | null;
  clientContactName: string | null;
  brandName: string;
}): string {
  const who =
    params.clientContactName?.trim() ||
    params.clientCompanyName?.trim() ||
    null;
  const greeting = who ? `Olá, <strong>${escapeHtml(who)}</strong>!` : "Olá!";
  const companyLine = params.clientCompanyName?.trim()
    ? `<p style="font-size:14px;line-height:1.6;">É um prazer iniciar a parceria com <strong>${escapeHtml(params.clientCompanyName.trim())}</strong>.</p>`
    : `<p style="font-size:14px;line-height:1.6;">É um prazer iniciar esta parceria com você.</p>`;

  return `
    <p style="font-size:15px;">${greeting}</p>
    ${companyLine}
    <p style="font-size:14px;line-height:1.6;">
      Seu cadastro foi ativado e nossa equipe já pode acompanhar os próximos
      passos do trabalho com <strong>${escapeHtml(params.brandName)}</strong>.
    </p>
    <p style="font-size:14px;line-height:1.6;">
      Se precisar de algo, responda este e-mail — alguém da nossa equipe
      retornará o contato.
    </p>`;
}

export function wrapClientWelcomeEmailFragment(
  branding: WelcomeEmailBranding,
  contentHtml: string,
): string {
  const headerHtml = coBrandHeaderHtml({
    spaceName: branding.brandName,
    spaceLogoUrl: branding.spaceLogoUrl ?? null,
    clientName: branding.clientCompanyName,
    clientLogoUrl: branding.clientLogoUrl ?? null,
  });
  return shell(headerHtml, "Bem-vindo(a) — parceria iniciada", contentHtml);
}

export function welcomeEmailSubject(params: { brandName: string }): string {
  return `Bem-vindo(a) à ${params.brandName}`;
}

export function welcomeEmail(params: WelcomeEmailParams): {
  subject: string;
  html: string;
} {
  const fragment = welcomeEmailBodyFragment({
    clientCompanyName: params.clientCompanyName,
    clientContactName: params.clientContactName,
    brandName: params.brandName,
  });
  return {
    subject: welcomeEmailSubject(params),
    html: wrapClientWelcomeEmailFragment(params, fragment),
  };
}
