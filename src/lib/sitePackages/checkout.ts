/**
 * Checkout Mercado Pago de um pacote público — reaproveita o gateway/webhook
 * já existentes (src/lib/pagamentos), pelo mesmo mecanismo de `reference`
 * usado pela Cobrança (ver lib/cobranca/gate.ts): aqui o prefixo é
 * `"dealcheckout:<dealId>"` em vez de `"invoice:<id>"`.
 *
 * O ponto central de segurança: o valor cobrado NUNCA vem do que o frontend
 * mandou pra /api/pagamentos/criar — `checkSitePackageCheckoutGate` relê o
 * Deal → SitePackage → Combo no banco e devolve o valor AUTORITATIVO, que a
 * rota usa no lugar do `amount` recebido (item 28 do briefing Combos Site:
 * preço manipulado via DevTools/API não pode chegar a um pagamento real).
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resolveSitePackagePrice } from "./repository";

const TENANT_ID = "leadforge";
const REFERENCE_PREFIX = "dealcheckout:";

export function buildDealCheckoutReference(dealId: string): string {
  return `${REFERENCE_PREFIX}${dealId}`;
}

const dealWithPackageInclude = {
  sitePackage: {
    include: {
      combo: {
        select: {
          id: true,
          name: true,
          idealPrice: true,
          status: true,
          deletedAt: true,
        },
      },
    },
  },
} as const;

export interface SitePackageCheckoutGateResult {
  allowed: boolean;
  reason: string | null;
  /** Valor autoritativo (resolvido no banco) — só preenchido quando `allowed`. */
  amount: number | null;
  dealId: string | null;
}

/** Portão aplicado à `reference` do checkout público (`"dealcheckout:<id>"`).
 *  Referência de outro formato não é bloqueada aqui (mesmo contrato de
 *  checkPaymentReferenceGate) — cada domínio só sabe responder pela sua própria
 *  referência. */
export async function checkSitePackageCheckoutGate(
  reference: string | null | undefined,
): Promise<SitePackageCheckoutGateResult> {
  if (!reference?.startsWith(REFERENCE_PREFIX)) {
    return { allowed: true, reason: null, amount: null, dealId: null };
  }
  const dealId = reference.slice(REFERENCE_PREFIX.length);
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, tenantId: TENANT_ID },
    include: dealWithPackageInclude,
  });
  if (!deal) {
    return {
      allowed: false,
      reason: "Negócio não encontrado.",
      amount: null,
      dealId,
    };
  }
  if (deal.stage === "WON") {
    return {
      allowed: false,
      reason: "Este pagamento já foi confirmado anteriormente.",
      amount: null,
      dealId,
    };
  }
  if (
    !deal.sitePackage ||
    !deal.sitePackage.active ||
    deal.sitePackage.deletedAt
  ) {
    return {
      allowed: false,
      reason: "Pacote indisponível para pagamento.",
      amount: null,
      dealId,
    };
  }
  const amount = resolveSitePackagePrice(deal.sitePackage);
  if (amount === null || amount <= 0) {
    return {
      allowed: false,
      reason: "Pacote sem preço configurado para checkout.",
      amount: null,
      dealId,
    };
  }
  return { allowed: true, reason: null, amount, dealId };
}

/**
 * Chamado pelo webhook do Mercado Pago quando um pagamento é aprovado — move
 * o Deal pra etapa WON do próprio pipeline dele. Idempotente: só age se o
 * negócio ainda não estiver WON (reprocessar o mesmo webhook não duplica
 * efeito). `estimatedValue` do Deal já foi congelado na criação (snapshot do
 * preço no momento do formulário) e não é reescrito aqui — preserva o valor
 * histórico mesmo que o pacote/Combo mude de preço depois (item 32).
 */
export async function settleSitePackageDealFromApprovedPayment(
  reference: string | null | undefined,
  paymentId: string | null,
): Promise<boolean> {
  if (!reference?.startsWith(REFERENCE_PREFIX)) return false;
  const dealId = reference.slice(REFERENCE_PREFIX.length);

  const deal = await prisma.deal.findFirst({
    where: { id: dealId, tenantId: TENANT_ID },
    select: { id: true, stage: true, pipelineId: true, metadata: true },
  });
  if (!deal || deal.stage === "WON") return false;

  const wonStage = deal.pipelineId
    ? await prisma.pipelineStage.findFirst({
        where: { pipelineId: deal.pipelineId, category: "WON" },
      })
    : null;

  // Preserva o metadata já gravado na criação (pageUrl/ip/userAgent) ao
  // acrescentar o paymentId — evita o update pisar nos dados de origem do lead.
  const previousMetadata =
    deal.metadata &&
    typeof deal.metadata === "object" &&
    !Array.isArray(deal.metadata)
      ? (deal.metadata as Record<string, unknown>)
      : {};

  await prisma.deal.update({
    where: { id: deal.id },
    data: {
      stage: "WON",
      stageId: wonStage?.id ?? undefined,
      wonAt: new Date(),
      nextAction: null,
      nextActionAt: null,
      ...(paymentId
        ? {
            metadata: {
              ...previousMetadata,
              paymentId,
            } as Prisma.InputJsonValue,
          }
        : {}),
    },
  });
  return true;
}

export interface DealCheckoutView {
  dealId: string;
  amount: number;
  description: string;
  packageName: string;
  payerEmail: string | null;
  payerName: string | null;
  payerPhone: string | null;
  payerDocType: "CPF" | "CNPJ" | null;
  payerDocNumber: string | null;
}

/** Dados pra renderizar a página pública de checkout de um pacote
 *  (/pagamento/pacote/[dealId]). `null` quando o Deal não existe, já foi
 *  pago (WON) ou o pacote não tem preço resolvível — a página trata como 404. */
export async function getDealCheckoutView(
  dealId: string,
): Promise<DealCheckoutView | null> {
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, tenantId: TENANT_ID },
    include: {
      ...dealWithPackageInclude,
      client: {
        select: {
          companyName: true,
          contactName: true,
          email: true,
          whatsapp: true,
          personType: true,
          cpfCnpj: true,
        },
      },
    },
  });
  if (!deal || deal.stage === "WON") return null;
  if (
    !deal.sitePackage ||
    !deal.sitePackage.active ||
    deal.sitePackage.deletedAt
  ) {
    return null;
  }
  const amount = resolveSitePackagePrice(deal.sitePackage);
  if (amount === null || amount <= 0) return null;

  return {
    dealId: deal.id,
    amount,
    description: `${deal.sitePackage.name} — LeadForge Digital`,
    packageName: deal.sitePackage.name,
    payerEmail: deal.client?.email ?? null,
    payerName: deal.client?.contactName ?? deal.client?.companyName ?? null,
    payerPhone: deal.client?.whatsapp ?? null,
    payerDocType:
      deal.client?.personType === "PJ"
        ? "CNPJ"
        : deal.client?.personType === "PF"
          ? "CPF"
          : null,
    payerDocNumber: deal.client?.cpfCnpj ?? null,
  };
}
