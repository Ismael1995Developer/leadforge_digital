/**
 * Avisos de conta. Falha de envio não desfaz a ação que já foi gravada.
 * O corpo não leva token, senha nem código.
 */

import { sendEmail } from "@backend/lib/email/sender";

async function sendNotice(
  to: string,
  subject: string,
  text: string,
): Promise<void> {
  try {
    await sendEmail({
      to,
      subject,
      html: `<p>${text}</p>`,
      text,
      senderProfile: "NO_REPLY",
    });
  } catch {
    // A conta já mudou. O aviso é pendência, não rollback.
  }
}

export async function notifyPasswordChanged(to: string): Promise<void> {
  await sendNotice(
    to,
    "Sua senha foi alterada — LeadForge OS",
    "A senha da sua conta foi alterada. Se você não fez isso, peça outra redefinição.",
  );
}

export async function notifyTwoFactorDisabled(to: string): Promise<void> {
  await sendNotice(
    to,
    "A verificação em duas etapas foi desativada — LeadForge OS",
    "A verificação em duas etapas da sua conta foi desativada. Se você não fez isso, troque a senha.",
  );
}
