/** E-mail do convite. Efeito colateral: nunca lança (a ação principal já valeu). */

import { sendEmail } from "@backend/lib/email/sender";
import { authorizedEmailOrigin } from "@backend/lib/public-origin";
import { TEAM_ROLE_LABEL } from "./roles";
import type { InvitableRole } from "./roles";

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export async function sendMemberInviteEmail(input: {
  to: string;
  organizationName: string;
  role: InvitableRole;
  token: string;
}): Promise<boolean> {
  try {
    const base = authorizedEmailOrigin();
    if (!base) return false;
    const link = `${base}/convite?token=${encodeURIComponent(input.token)}`;
    const org = escapeHtml(input.organizationName);
    const text = `Você foi convidado para a equipe de ${input.organizationName} no LeadForge Flow (${TEAM_ROLE_LABEL[input.role]}). Aceite em até 72 horas: ${link}`;
    const r = await sendEmail({
      to: input.to,
      subject: `Convite para a equipe de ${input.organizationName}`,
      html: `<p>Você foi convidado para a equipe de <strong>${org}</strong> no LeadForge Flow (${TEAM_ROLE_LABEL[input.role]}).</p><p><a href="${link}">Aceitar convite</a></p><p>O link vale por 72 horas e só pode ser usado uma vez.</p>`,
      text,
      senderProfile: "NO_REPLY",
    });
    return Boolean(r && (r as { success?: boolean }).success);
  } catch {
    return false;
  }
}
