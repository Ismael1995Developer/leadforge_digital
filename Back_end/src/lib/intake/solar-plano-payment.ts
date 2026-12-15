/**
 * Registra/atualiza o pagamento de uma assinatura de plano (site Ultratech,
 * seção Planos) vinculado ao Client (via `reference` = clientId). Dispara o
 * e-mail de confirmação SÓ na transição pra "approved" — não a cada webhook
 * (evita reenviar o e-mail toda vez que o MP reconfirma o mesmo status).
 *
 * @deprecated Repasse do checkout ANTIGO do site da Ultratech (Mercado Pago da
 * própria Ultratech). O pagamento passou para o checkout hospedado da
 * LeadForge (lib/intake/ultratech-checkout.ts). Fica só para a versão da
 * Ultratech que está no ar continuar funcionando até o deploy da nova;
 * remover num PR futuro, depois que a Ultratech nova estiver publicada.
 */

import { prisma } from "@backend/lib/prisma";
import { NotFoundError } from "@backend/lib/api";
import { sendEmail } from "@backend/lib/email/sender";
import {
  recordPayment,
  updatePaymentByExternalId,
  type CreatePaymentInput,
  type PaymentResult,
} from "@backend/lib/pagamentos";
import {
  planoPaymentConfirmationEmail,
  planoUltratechNotificationEmail,
} from "./solar-plano-emails";
import { conferirPagamento, numeroDoData } from "./ultratech-precos";

const TENANT_ID = "leadforge";
const SPACE = "solar";
const ULTRATECH_EMAIL =
  process.env.ULTRATECH_NOTIFY_EMAIL || "ultratechsistemas@gmail.com";

export interface SolarPlanoPaymentInput {
  clientId: string;
  externalId: string;
  status: PaymentResult["status"];
  statusDetail?: string;
  amount: number;
  method?: string;
  payerEmail?: string;
  raw?: unknown;
}

export async function upsertSolarPlanPayment(
  input: SolarPlanoPaymentInput,
): Promise<void> {
  const client = await prisma.client.findFirst({
    where: { id: input.clientId, tenantId: TENANT_ID, space: SPACE },
    select: {
      id: true,
      companyName: true,
      whatsapp: true,
      email: true,
      data: true,
    },
  });
  if (!client) {
    throw new NotFoundError("Cliente não encontrado no espaço solar.");
  }

  const existingPayment = await prisma.payment.findFirst({
    where: { externalId: input.externalId, provider: "mercadopago" },
    select: { status: true },
  });
  const wasApproved = existingPayment?.status === "approved";

  // Feature-069.2: aprovado com valor abaixo do calculado no servidor não
  // vale como pago (vai para revisão e não dispara a confirmação).
  const devido = numeroDoData(
    ((client.data ?? {}) as Record<string, unknown>).valorPlano,
  );
  const conferido = conferirPagamento(input, devido);
  if (conferido.divergente) {
    console.error("[intake-plano-pagamento] valor pago abaixo do devido", {
      clientId: client.id,
      externalId: input.externalId,
    });
  }

  const result: PaymentResult = {
    externalId: input.externalId,
    status: conferido.status,
    statusDetail: conferido.statusDetail,
    method: input.method,
    raw: input.raw,
  };

  if (existingPayment) {
    await updatePaymentByExternalId(input.externalId, result);
  } else {
    const createInput: CreatePaymentInput = {
      amount: input.amount,
      description: `Assinatura de plano (cliente ${client.id})`,
      paymentMethodId: input.method ?? "",
      paymentType: "credit_card", // não usado no registro, só satisfaz o tipo
      payerEmail: input.payerEmail ?? client.email ?? "",
      reference: client.id,
      space: SPACE,
    };
    await recordPayment(createInput, result);
  }

  const becameApproved = conferido.status === "approved" && !wasApproved;
  if (becameApproved && client.email) {
    const data = (client.data ?? {}) as Record<string, unknown>;
    const emailData = {
      nome: client.companyName,
      whatsapp: client.whatsapp,
      plano: String(data.plano ?? "Ultratech"),
      ciclo: data.cicloPlano === "anual" ? "anual" : "mensal",
      valor: input.amount,
    };
    Promise.allSettled([
      sendEmail({
        to: client.email,
        subject: "Pagamento confirmado — Ultratech Sistemas",
        html: planoPaymentConfirmationEmail(emailData),
        senderProfile: "FINANCE",
      }),
      sendEmail({
        to: ULTRATECH_EMAIL,
        subject: `Nova assinatura paga — ${client.companyName}`,
        html: planoUltratechNotificationEmail({
          ...emailData,
          email: client.email,
          clientId: client.id,
        }),
        senderProfile: "SUPPORT",
      }),
    ]).catch(() => {});
  }
}
