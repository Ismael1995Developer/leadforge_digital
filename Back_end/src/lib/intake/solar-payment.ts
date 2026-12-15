/**
 * Registra/atualiza o pagamento de um projeto de MICROGERAÇÃO vindo do site
 * Ultratech. O Ultratech não tem banco — cria o pedido no Mercado Pago com a
 * própria credencial e chama isto (servidor-a-servidor, mesmo segredo da
 * intake de projeto) tanto na criação quanto no webhook, pra manter o Payment
 * vinculado ao Project (via `reference` = projectId) atualizado por aqui.
 *
 * @deprecated Repasse do checkout ANTIGO do site da Ultratech (Mercado Pago da
 * própria Ultratech). O pagamento passou para o checkout hospedado da
 * LeadForge (lib/intake/ultratech-checkout.ts). Fica só para a versão da
 * Ultratech que está no ar continuar funcionando até o deploy da nova;
 * remover num PR futuro, depois que a Ultratech nova estiver publicada.
 */

import { prisma } from "@backend/lib/prisma";
import { NotFoundError } from "@backend/lib/api";
import {
  recordPayment,
  updatePaymentByExternalId,
  type CreatePaymentInput,
  type PaymentResult,
} from "@backend/lib/pagamentos";
import { conferirPagamento, numeroDoData } from "./ultratech-precos";

const TENANT_ID = "leadforge";
const SPACE = "solar";

export interface SolarPaymentInput {
  projectId: string;
  externalId: string;
  status: PaymentResult["status"];
  statusDetail?: string;
  amount: number;
  method?: string;
  payerEmail?: string;
  raw?: unknown;
}

export async function upsertSolarProjectPayment(
  input: SolarPaymentInput,
): Promise<void> {
  const project = await prisma.project.findFirst({
    where: { id: input.projectId, tenantId: TENANT_ID, space: SPACE },
    select: { id: true, data: true },
  });
  if (!project) {
    throw new NotFoundError("Projeto não encontrado no espaço solar.");
  }

  // Feature-069.2: aprovado com valor abaixo do calculado no servidor não
  // vale como pago (vai para revisão).
  const devido = numeroDoData(
    ((project.data ?? {}) as Record<string, unknown>).precoEstimado,
  );
  const conferido = conferirPagamento(input, devido);
  if (conferido.divergente) {
    console.error("[intake-solar-pagamento] valor pago abaixo do devido", {
      projectId: project.id,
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

  const existing = await prisma.payment.findFirst({
    where: { externalId: input.externalId, provider: "mercadopago" },
    select: { id: true },
  });

  if (existing) {
    await updatePaymentByExternalId(input.externalId, result);
    return;
  }

  const createInput: CreatePaymentInput = {
    amount: input.amount,
    description: `Projeto de microgeração ${project.id} (site Ultratech)`,
    paymentMethodId: input.method ?? "",
    paymentType: "credit_card", // não usado no registro, só satisfaz o tipo
    payerEmail: input.payerEmail ?? "",
    reference: project.id,
    space: SPACE,
  };
  await recordPayment(createInput, result);
}
