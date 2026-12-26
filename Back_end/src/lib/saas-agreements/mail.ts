/**
 * E-mails do convênio ao titular (Feature-078): desconto aprovado, desligado
 * ou religado. Efeito secundário: NUNCA lança e nunca desfaz a decisão do
 * Master; falha vira linha na trilha, sem dado pessoal. O texto não traz OAB,
 * CPF, nem o motivo interno escrito pelo Master.
 */

import type { PrismaClient } from "@prisma/client";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import {
  brandedButton,
  brandedEmailShell,
  brandedParagraph,
} from "@backend/lib/email/layout/branded-shell";
import { sendEmail } from "@backend/lib/email/sender";
import { authorizedEmailOrigin } from "@backend/lib/public-origin";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import { escapeHtml } from "@backend/lib/shared/html";
import { productEmailTheme } from "../saas-billing/email-theme";
import { billingBrand } from "../saas-billing/format";
import { describeDiscount, parseTerms } from "./rules";

export type AgreementMailKind = "approved" | "benefit_on" | "benefit_off";

/** Texto puro da mensagem (testável sem banco). */
export function agreementMailText(input: {
  kind: AgreementMailKind;
  brand: string;
  partnerName: string;
  discount: string;
}): { subject: string; paragraphs: string[] } {
  const { brand, partnerName, discount } = input;
  if (input.kind === "benefit_off") {
    return {
      subject: `O desconto do convênio ${partnerName} foi desativado`,
      paragraphs: [
        `O desconto do convênio ${partnerName} na sua assinatura do ${brand} foi desativado.`,
        "As cobranças já emitidas não mudam. A partir da próxima cobrança, vale o preço normal do seu plano.",
        "Se você acha que isso é um engano, responda pelo suporte com os seus dados do convênio.",
      ],
    };
  }
  return {
    subject: `Seu desconto do convênio ${partnerName} está ativo`,
    paragraphs: [
      `O convênio ${partnerName} foi confirmado na sua conta do ${brand}: ${discount}.`,
      "O desconto entra sozinho na próxima cobrança. Você não precisa digitar o código de novo.",
    ],
  };
}

export async function sendAgreementMail(
  db: PrismaClient,
  redemptionId: string,
  kind: AgreementMailKind,
): Promise<boolean> {
  try {
    const row = await db.saasPartnerAgreementRedemption.findUnique({
      where: { id: redemptionId },
      select: {
        userId: true,
        terms: true,
        product: { select: { key: true } },
        agreement: { select: { partnerName: true } },
      },
    });
    const base = authorizedEmailOrigin();
    const discount = row ? describeDiscount(parseTerms(row.terms)) : null;
    if (!row || !base || !discount) return false;
    const holder = await db.user.findUnique({
      where: { id: row.userId },
      select: { email: true, active: true },
    });
    if (!holder?.active || !holder.email) return false;

    const productKey = row.product.key;
    const text = agreementMailText({
      kind,
      brand: billingBrand(productKey),
      partnerName: row.agreement.partnerName,
      discount,
    });
    const link = `${base}/conta/plano?produto=${productKey}`;
    const button = "Abrir minha assinatura";
    const theme = productEmailTheme(productKey, base);
    const html = theme
      ? brandedEmailShell(theme, {
          preheader: text.subject,
          title: text.subject,
          inner: [
            ...text.paragraphs.map((p) => brandedParagraph(escapeHtml(p))),
            brandedButton(theme, link, button),
          ].join(""),
          footerNote: "Esta mensagem é automática.",
        })
      : `<div>${text.paragraphs
          .map((p) => `<p>${escapeHtml(p)}</p>`)
          .join("")}<p><a href="${escapeHtml(link)}">${button}</a></p></div>`;
    const result = await sendEmail({
      to: holder.email,
      subject: text.subject,
      html,
      text: `${text.paragraphs.join("\n\n")}\n\n${link}`,
      senderProfile: "NO_REPLY",
    });
    if ((result as { success?: boolean }).success === false) {
      throw new Error("send_failed");
    }
    return true;
  } catch {
    await logCommercialEvent({
      tenantId: AGENCY_CRM_TENANT_ID,
      space: AGENCY_CRM_SPACE,
      type: "saas.agreement_mail_failed",
      message: "E-mail do convênio não enviado",
      metadata: { redemptionId, kind },
    }).catch(() => undefined);
    return false;
  }
}
