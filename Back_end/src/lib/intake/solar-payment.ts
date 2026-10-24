/**
 * Registra/atualiza o pagamento de um projeto de MICROGERAÇÃO vindo do site
 * Ultratech. O Ultratech não tem banco — cria o pedido no Mercado Pago com a
 * própria credencial e chama isto (servidor-a-servidor, mesmo segredo da
 * intake de projeto) tanto na criação quanto no webhook, pra manter o Payment
 * vinculado ao Project (via `reference` = projectId) atualizado por aqui.
 */

import { prisma } from "@backend/lib/prisma";
import { NotFoundError } from "@backend/lib/api";
import {
  recordPayment,
  updatePaymentByExternalId,
  type CreatePaymentInput,
  type PaymentResult,
} from "@backend/lib/pagamentos";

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
    select: { id: true },
  });
  if (!project) {
    throw new NotFoundError("Projeto não encontrado no espaço solar.");
  }

  const result: PaymentResult = {
    externalId: input.externalId,
    status: input.status,
    statusDetail: input.statusDetail,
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
