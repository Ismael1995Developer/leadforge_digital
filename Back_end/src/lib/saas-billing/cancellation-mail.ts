/**
 * E-mail ao titular quando ele cancela ou desfaz o cancelamento (Feature-058.3;
 * envio autorizado pelo dono em 2026-11-24).
 *
 * Regras (as mesmas dos demais e-mails de cobrança, `mail.ts`):
 * - efeito colateral: NUNCA lança e nunca desfaz o cancelamento do cliente;
 * - idempotente pela chave do pedido do cliente (`idempotencyKey`): repetir a
 *   chamada não reenvia;
 * - só vai ao titular da assinatura (e-mail lido do usuário, nunca do corpo);
 * - falha de envio vira pendência registrada (`email_failed`), sem dado pessoal;
 * - o texto não traz valor nem dado de cartão: só plano e data de fim do acesso.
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
import { loadPackageLabels } from "../saas-catalog/package-labels";
import { billingBrand } from "./format";
import { productEmailTheme } from "./email-theme";

export type CancellationMailKind = "cancelled" | "revoked";

const SUBJECT: Record<CancellationMailKind, string> = {
  cancelled: "Confirmamos o cancelamento da sua assinatura",
  revoked: "Seu cancelamento foi desfeito",
};

const day = (date: Date) =>
  date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

export interface CancellationMailText {
  subject: string;
  paragraphs: string[];
  button: string;
}

/** Texto puro da mensagem (testável sem banco). */
export function cancellationMailText(input: {
  kind: CancellationMailKind;
  brand: string;
  packageLabel: string;
  accessUntil: Date | null;
}): CancellationMailText {
  const until = input.accessUntil ? day(input.accessUntil) : null;
  if (input.kind === "revoked") {
    return {
      subject: SUBJECT.revoked,
      paragraphs: [
        `Você desfez o cancelamento da assinatura do ${input.brand} (${input.packageLabel}).`,
        "Sua assinatura continua ativa e a próxima renovação segue normalmente.",
      ],
      button: "Abrir minha assinatura",
    };
  }
  return {
    subject: SUBJECT.cancelled,
    paragraphs: [
      `Recebemos o seu pedido de cancelamento da assinatura do ${input.brand} (${input.packageLabel}).`,
      until
        ? `Você continua com acesso até ${until}. Depois dessa data não haverá novas cobranças.`
        : "O acesso foi encerrado e não haverá novas cobranças.",
      "Mudou de ideia? Enquanto o período pago não acabar, você pode desfazer o cancelamento pela sua assinatura.",
    ],
    button: "Abrir minha assinatura",
  };
}

/**
 * Envia a confirmação. Devolve `true` se o e-mail saiu. Nunca lança.
 */
export async function sendCancellationEmail(
  db: PrismaClient,
  input: {
    subscriptionId: string;
    kind: CancellationMailKind;
    /** Chave do pedido do cliente: garante um e-mail por pedido. */
    requestKey: string;
  },
): Promise<boolean> {
  const key = `mail:cancel_${input.kind}:${input.subscriptionId}:${input.requestKey}`;
  try {
    const already = await db.saasBillingEvent.findUnique({
      where: { dedupKey: key },
      select: { id: true },
    });
    if (already) return false;
    const sub = await db.saasSubscription.findUnique({
      where: { id: input.subscriptionId },
      select: {
        holderUserId: true,
        currentPeriodEnd: true,
        status: true,
        packageCode: true,
        product: { select: { key: true } },
      },
    });
    const base = authorizedEmailOrigin();
    if (!sub || !base) return false;
    const holder = await db.user.findUnique({
      where: { id: sub.holderUserId },
      select: { email: true, active: true },
    });
    if (!holder?.active || !holder.email) return false;

    const productKey = sub.product.key;
    const labels = await loadPackageLabels(db);
    const text = cancellationMailText({
      kind: input.kind,
      brand: billingBrand(productKey),
      packageLabel: labels[sub.packageCode] ?? sub.packageCode,
      accessUntil:
        sub.status === "cancel_at_period_end" ? sub.currentPeriodEnd : null,
    });
    const link = `${base}/conta/plano?produto=${productKey}`;
    const theme = productEmailTheme(productKey, base);
    const inner = [
      ...text.paragraphs.map((p) => brandedParagraph(escapeHtml(p))),
      theme ? brandedButton(theme, link, text.button) : "",
    ].join("");
    const html = theme
      ? brandedEmailShell(theme, {
          preheader: text.subject,
          title: text.subject,
          inner,
          footerNote: "Esta mensagem é automática.",
        })
      : `<div>${text.paragraphs
          .map((p) => `<p>${escapeHtml(p)}</p>`)
          .join(
            "",
          )}<p><a href="${escapeHtml(link)}">${escapeHtml(text.button)}</a></p></div>`;

    const result = await sendEmail({
      to: holder.email,
      subject: text.subject,
      html,
      text: `${text.paragraphs.join("\n\n")}\n\n${link}`,
      senderProfile: "NO_REPLY",
    });
    const failed = (result as { success?: boolean }).success === false;
    await db.saasBillingEvent.createMany({
      data: [
        {
          subscriptionId: input.subscriptionId,
          source: "customer",
          dedupKey: failed ? `${key}:failed` : key,
          type: failed ? "email_failed" : "email_sent",
          safeFields: { kind: `cancel_${input.kind}` },
        },
      ],
      skipDuplicates: true,
    });
    return !failed;
  } catch {
    // Efeito secundário: o cancelamento do cliente já está gravado.
    return false;
  }
}
