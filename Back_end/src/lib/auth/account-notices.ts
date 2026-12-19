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

/** Feature-076.6: primeira senha de uma conta que só entrava pelo provedor. */
export async function notifyPasswordSet(to: string): Promise<void> {
  await sendNotice(
    to,
    "Uma senha foi definida na sua conta — LeadForge OS",
    "Uma senha foi definida na sua conta. Agora você também pode entrar com e-mail e senha. Se você não fez isso, peça uma redefinição de senha e fale com o suporte.",
  );
}

/** Feature-076.6: provedor externo (Google, Microsoft) vinculado à conta. */
export async function notifyIdentityLinked(
  to: string,
  providerLabel: string,
): Promise<void> {
  await sendNotice(
    to,
    `Acesso com ${providerLabel} vinculado — LeadForge OS`,
    `Um acesso com ${providerLabel} foi vinculado à sua conta. Se você não fez isso, entre na conta, desvincule esse acesso em Configurações e troque a senha.`,
  );
}

/** Feature-076.6: provedor externo desvinculado da conta. */
export async function notifyIdentityUnlinked(
  to: string,
  providerLabel: string,
): Promise<void> {
  await sendNotice(
    to,
    `Acesso com ${providerLabel} desvinculado — LeadForge OS`,
    `O acesso com ${providerLabel} foi desvinculado da sua conta. Se você não fez isso, troque a senha e fale com o suporte.`,
  );
}
