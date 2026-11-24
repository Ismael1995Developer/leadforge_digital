/**
 * E-mail ao titular a partir da central (Feature-058.3 e 058.4: comunicado e recuperação). Só quando o Master marca
 * "enviar também por e-mail". Vai ao TITULAR da assinatura do produto (e-mail
 * lido do usuário, nunca de entrada), uma vez por comunicado × organização ×
 * produto (o chamador só envia quando a notificação é CRIADA; repetir o job cai
 * em `duplicate`). Nunca lança. Texto puro: título e corpo já passaram por
 * `cleanText` e aqui são escapados.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import {
  brandedButton,
  brandedEmailShell,
  brandedParagraph,
} from "@backend/lib/email/layout/branded-shell";
import { sendEmail } from "@backend/lib/email/sender";
import { authorizedEmailOrigin } from "@backend/lib/public-origin";
import { escapeHtml } from "@backend/lib/shared/html";
import { productEmailTheme } from "@backend/lib/saas-billing/email-theme";

type Db = PrismaClient | Prisma.TransactionClient;

export async function sendClientEmail(
  db: Db,
  input: {
    organizationId: string;
    productKey: string;
    title: string;
    body: string;
  },
): Promise<boolean> {
  try {
    const base = authorizedEmailOrigin();
    if (!base) return false;
    const sub = await db.saasSubscription.findFirst({
      where: {
        organizationId: input.organizationId,
        product: { key: input.productKey },
      },
      orderBy: { createdAt: "desc" },
      select: { holderUserId: true },
    });
    if (!sub) return false;
    const holder = await db.user.findUnique({
      where: { id: sub.holderUserId },
      select: { email: true, active: true },
    });
    if (!holder?.active || !holder.email) return false;

    const link = `${base}/conta/plano?produto=${input.productKey}`;
    const theme = productEmailTheme(input.productKey, base);
    const html = theme
      ? brandedEmailShell(theme, {
          preheader: input.title,
          title: input.title,
          inner:
            brandedParagraph(escapeHtml(input.body)) +
            brandedButton(theme, link, "Abrir minha conta"),
          footerNote: "Esta mensagem é automática.",
        })
      : `<div><h2>${escapeHtml(input.title)}</h2><p>${escapeHtml(input.body)}</p><p><a href="${escapeHtml(link)}">Abrir minha conta</a></p></div>`;
    const result = await sendEmail({
      to: holder.email,
      subject: input.title,
      html,
      text: `${input.title}\n\n${input.body}\n\n${link}`,
      senderProfile: "NO_REPLY",
    });
    return (result as { success?: boolean }).success !== false;
  } catch {
    return false;
  }
}
