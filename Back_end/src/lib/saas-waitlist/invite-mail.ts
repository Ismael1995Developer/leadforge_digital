/**
 * E-mail de convite da lista de espera (Feature-058.5; autorizado pelo dono em
 * 2026-11-24). É um botão MANUAL do Master: convidar o lote só marca; enviar o
 * e-mail é uma segunda ação explícita.
 *
 * Regras:
 * - só quem está `INVITED` no lote, com consentimento gravado, sem anonimização
 *   e sem `inviteEmailSentAt`: reenviar o botão nunca repete para a mesma pessoa;
 * - o destinatário é o e-mail que a própria pessoa informou na inscrição;
 * - o texto traz o link do cadastro e o link para sair da lista;
 * - falha de envio de UMA pessoa não derruba as outras e fica para uma nova
 *   tentativa (a marca só grava depois de enviado);
 * - nenhum dado pessoal em log.
 */

import type { PrismaClient } from "@prisma/client";
import {
  brandedButton,
  brandedEmailShell,
  brandedParagraph,
} from "@backend/lib/email/layout/branded-shell";
import { sendEmail } from "@backend/lib/email/sender";
import { authorizedEmailOrigin } from "@backend/lib/public-origin";
import { escapeHtml } from "@backend/lib/shared/html";
import { productEmailTheme } from "@backend/lib/saas-billing/email-theme";
import { NotFoundError } from "@backend/lib/api-errors";

export interface InviteMailResult {
  sent: number;
  failed: number;
  /** Já tinham recebido antes (ou não são mais elegíveis). */
  skipped: number;
}

export function inviteMailText(input: {
  name: string;
  title: string;
  signupUrl: string;
  leaveUrl: string;
}): { subject: string; paragraphs: string[]; button: string } {
  const first = input.name.trim().split(/\s+/)[0] || "";
  return {
    subject: `Sua vaga chegou: ${input.title}`,
    paragraphs: [
      first ? `Olá, ${first}!` : "Olá!",
      `Você pediu para entrar na lista de espera de “${input.title}” e a sua vez chegou.`,
      "Use o botão abaixo para criar a sua conta.",
      "Se não quiser mais receber convites, você pode sair da lista a qualquer momento.",
    ],
    button: "Criar minha conta",
  };
}

export async function sendInviteEmails(
  db: PrismaClient,
  listId: string,
  batchId: string,
): Promise<InviteMailResult> {
  const list = await db.saasWaitlist.findFirst({
    where: { id: listId, deletedAt: null },
    select: { slug: true, title: true, productKey: true },
  });
  if (!list) throw new NotFoundError("lista inexistente");
  const base = authorizedEmailOrigin();
  const total = await db.saasWaitlistEntry.count({
    where: { waitlistId: listId, inviteBatchId: batchId },
  });
  const pending = await db.saasWaitlistEntry.findMany({
    where: {
      waitlistId: listId,
      inviteBatchId: batchId,
      status: "INVITED",
      deletedAt: null,
      anonymizedAt: null,
      inviteEmailSentAt: null,
    },
    orderBy: { createdAt: "asc" },
    take: 500,
    select: { id: true, name: true, email: true },
  });
  const result: InviteMailResult = {
    sent: 0,
    failed: 0,
    skipped: total - pending.length,
  };
  if (!base) {
    result.failed = pending.length;
    return result;
  }
  const signupUrl = `${base}/cadastro?produto=${encodeURIComponent(list.productKey)}`;
  const leaveUrl = `${base}/lista-espera/${encodeURIComponent(list.slug)}/sair`;
  const theme = productEmailTheme(list.productKey, base);

  for (const entry of pending) {
    try {
      const text = inviteMailText({
        name: entry.name,
        title: list.title,
        signupUrl,
        leaveUrl,
      });
      const inner = text.paragraphs
        .map((p) => brandedParagraph(escapeHtml(p)))
        .join("");
      const html = theme
        ? brandedEmailShell(theme, {
            preheader: text.subject,
            title: text.subject,
            inner:
              inner +
              brandedButton(theme, signupUrl, text.button) +
              brandedParagraph(
                `<a href="${escapeHtml(leaveUrl)}">Sair da lista</a>`,
              ),
            footerNote: "Você recebeu este e-mail porque entrou na lista.",
          })
        : `<div>${text.paragraphs
            .map((p) => `<p>${escapeHtml(p)}</p>`)
            .join(
              "",
            )}<p><a href="${escapeHtml(signupUrl)}">${escapeHtml(text.button)}</a></p><p><a href="${escapeHtml(leaveUrl)}">Sair da lista</a></p></div>`;
      const out = await sendEmail({
        to: entry.email,
        subject: text.subject,
        html,
        text: `${text.paragraphs.join("\n\n")}\n\n${signupUrl}\n\nPara sair da lista: ${leaveUrl}`,
        senderProfile: "NO_REPLY",
      });
      if ((out as { success?: boolean }).success === false) {
        result.failed += 1;
        continue;
      }
      // A condição repete na gravação: um clique duplo não conta duas vezes.
      const done = await db.saasWaitlistEntry.updateMany({
        where: { id: entry.id, inviteEmailSentAt: null },
        data: { inviteEmailSentAt: new Date() },
      });
      if (done.count > 0) result.sent += 1;
    } catch {
      result.failed += 1;
    }
  }
  return result;
}
