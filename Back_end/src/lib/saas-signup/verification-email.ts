/**
 * E-mail de confirmação do cadastro: leva o LINK (24 h) e o CÓDIGO de 6 dígitos
 * (15 min). Um único ponto de envio para o cadastro e o reenvio. Nunca lança:
 * falha de e-mail vira `false` e o titular pede o reenvio.
 *
 * Feature-033.C6: versão em texto puro, link visível (a URL por extenso) e a
 * marca do produto no assunto (LegisPro para `erp_juridico`).
 */
import { prisma } from "@backend/lib/prisma";
import { createEmailVerificationToken } from "@backend/lib/auth/email-verification";
import { createEmailVerificationCode } from "@backend/lib/auth/email-verification-code";
import { sendEmail } from "@backend/lib/email/sender";
import { authorizedEmailOrigin } from "@backend/lib/public-origin";
import { signupBrand } from "./products";

export function verificationEmailSubject(productKey?: string | null): string {
  return `Confirme seu e-mail — ${signupBrand(productKey)}`;
}

export function verificationEmailHtml(
  link: string,
  code: string | null,
  brand = "LeadForge OS",
): string {
  const codeBlock = code
    ? `<p>Seu código de confirmação: <strong style="font-size:22px;letter-spacing:4px">${code}</strong><br/>Ele vale por 15 minutos.</p><p>Ou use o link (vale por 24 horas):</p>`
    : `<p>Use o link (vale por 24 horas):</p>`;
  return `<p>Confirme seu e-mail no ${brand}.</p>${codeBlock}<p><a href="${link}">Confirmar e-mail</a></p><p>Se o botão não abrir, copie este endereço no navegador:<br/>${link}</p><p>Se você não pediu este cadastro, ignore esta mensagem.</p>`;
}

export function verificationEmailText(
  link: string,
  code: string | null,
  brand = "LeadForge OS",
): string {
  return [
    `Confirme seu e-mail no ${brand}.`,
    "",
    ...(code
      ? [`Seu código de confirmação: ${code} (vale por 15 minutos).`, ""]
      : []),
    "Ou use o link (vale por 24 horas):",
    link,
    "",
    "Se você não pediu este cadastro, ignore esta mensagem.",
  ].join("\n");
}

export async function sendVerificationEmail(userId: string): Promise<boolean> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, signupDraft: { select: { productKey: true } } },
    });
    if (!user) return false;
    const base = authorizedEmailOrigin();
    if (!base) return false;
    const token = await createEmailVerificationToken(userId);
    // O código é um complemento: `null` = limite de emissões por hora OU falha ao
    // gerá-lo (ex.: AUTH_SECRET ausente). Em qualquer caso o LINK continua sendo
    // enviado — a confirmação do e-mail nunca depende do código.
    const code = await createEmailVerificationCode(userId).catch(() => null);
    const productKey = user.signupDraft?.productKey;
    const brand = signupBrand(productKey);
    const link = `${base}/verificar-email?token=${token}`;
    const result = await sendEmail({
      to: user.email,
      subject: verificationEmailSubject(productKey),
      html: verificationEmailHtml(link, code, brand),
      text: verificationEmailText(link, code, brand),
      senderProfile: "NO_REPLY",
    });
    return Boolean((result as { success?: boolean }).success ?? true);
  } catch {
    return false;
  }
}
