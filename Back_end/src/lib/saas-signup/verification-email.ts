/**
 * E-mail de confirmação do cadastro: leva o LINK (24 h) e o CÓDIGO de 6 dígitos
 * (15 min). Um único ponto de envio para o cadastro e o reenvio. Nunca lança:
 * falha de e-mail vira `false` e o titular pede o reenvio.
 */
import { prisma } from "@backend/lib/prisma";
import { createEmailVerificationToken } from "@backend/lib/auth/email-verification";
import { createEmailVerificationCode } from "@backend/lib/auth/email-verification-code";
import { sendEmail } from "@backend/lib/email/sender";
import { authorizedEmailOrigin } from "@backend/lib/public-origin";

export function verificationEmailHtml(
  link: string,
  code: string | null,
): string {
  const codeBlock = code
    ? `<p>Seu código de confirmação: <strong style="font-size:22px;letter-spacing:4px">${code}</strong><br/>Ele vale por 15 minutos.</p><p>Ou use o link (vale por 24 horas):</p>`
    : `<p>Use o link (vale por 24 horas):</p>`;
  return `<p>Confirme seu e-mail no LeadForge OS.</p>${codeBlock}<p><a href="${link}">Confirmar e-mail</a></p>`;
}

export async function sendVerificationEmail(userId: string): Promise<boolean> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    if (!user) return false;
    const base = authorizedEmailOrigin();
    if (!base) return false;
    const token = await createEmailVerificationToken(userId);
    // `null` = limite de códigos por hora: o link continua sendo enviado.
    const code = await createEmailVerificationCode(userId);
    const result = await sendEmail({
      to: user.email,
      subject: "Confirme seu e-mail — LeadForge OS",
      html: verificationEmailHtml(
        `${base}/verificar-email?token=${token}`,
        code,
      ),
      senderProfile: "NO_REPLY",
    });
    return Boolean((result as { success?: boolean }).success ?? true);
  } catch {
    return false;
  }
}
