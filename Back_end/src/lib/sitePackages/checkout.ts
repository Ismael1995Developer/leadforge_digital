/**
 * Checkout Mercado Pago de um pacote público — reaproveita o gateway/webhook
 * já existentes (Back_end/src/lib/pagamentos), pelo mesmo mecanismo de `reference`
 * usado pela Cobrança (ver lib/cobranca/gate.ts): aqui o prefixo é
 * `"sitepkgcheckout:<clientId>:<sitePackageId>"` em vez de `"invoice:<id>"`.
 *
 * O ponto central de segurança: o valor cobrado NUNCA vem do que o frontend
 * mandou pra /api/pagamentos/criar — `checkSitePackageCheckoutGate` relê o
 * SitePackage → Combo no banco e devolve o valor AUTORITATIVO, que a rota usa
 * no lugar do `amount` recebido (item 28 do briefing Combos Site: preço
 * manipulado via DevTools/API não pode chegar a um pagamento real).
 *
 * Diferente do fluxo de Teste grátis/URL personalizada/Proposta, uma compra
 * via Mercado Pago NÃO cria Deal/card de CRM — uma compra confirmada não é
 * um lead precisando de atendimento comercial. O cliente fica com
 * `status=LEAD` (não "ativo só por preencher formulário") até o webhook
 * confirmar o pagamento aprovado, quando vira `ACTIVE` e ganha um registro em
 * ContractedService (ver lib/clientes/servicos-contratados) com o pacote, o
 * valor e a referência do pagamento — idempotente por `paymentReference`.
 */

import { prisma } from "@backend/lib/prisma";
import {
  getActiveSitePackageById,
  resolveSitePackagePrice,
} from "./repository";
import { createContractedService } from "@backend/lib/clientes/servicos-contratados";
import { ensureClientWelcomeEmail } from "@backend/lib/clientes/welcome";
import { SITE_PACKAGE_CATEGORY_LABELS } from "./types";
import { isSpaceId, DEFAULT_SPACE } from "@backend/lib/spaces/config";

const TENANT_ID = "leadforge";
const REFERENCE_PREFIX = "sitepkgcheckout:";

export function buildSitePackageCheckoutReference(
  clientId: string,
  sitePackageId: string,
): string {
  return `${REFERENCE_PREFIX}${clientId}:${sitePackageId}`;
}

function parseReference(
  reference: string | null | undefined,
): { clientId: string; sitePackageId: string } | null {
  if (!reference?.startsWith(REFERENCE_PREFIX)) return null;
  const [clientId, sitePackageId] = reference
    .slice(REFERENCE_PREFIX.length)
    .split(":");
  if (!clientId || !sitePackageId) return null;
  return { clientId, sitePackageId };
}

export interface SitePackageCheckoutGateResult {
  allowed: boolean;
  reason: string | null;
  /** Valor autoritativo (resolvido no banco) — só preenchido quando `allowed`. */
  amount: number | null;
  clientId: string | null;
  sitePackageId: string | null;
  /** Escopo AUTORITATIVO (do SitePackage no banco) — a rota o aplica no
   *  Payment em vez do `space`/tenant que o navegador mandou (PR 4E.1). */
  tenantId: string | null;
  space: string | null;
}

/** Portão aplicado à `reference` do checkout público
 *  (`"sitepkgcheckout:<clientId>:<sitePackageId>"`). Referência de outro
 *  formato não é bloqueada aqui (mesmo contrato de checkPaymentReferenceGate)
 *  — cada domínio só sabe responder pela sua própria referência. */
export async function checkSitePackageCheckoutGate(
  reference: string | null | undefined,
): Promise<SitePackageCheckoutGateResult> {
  const parsed = parseReference(reference);
  if (!parsed) {
    return {
      allowed: true,
      reason: null,
      amount: null,
      clientId: null,
      sitePackageId: null,
      tenantId: null,
      space: null,
    };
  }
  const { clientId, sitePackageId } = parsed;

  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId: TENANT_ID },
    select: { id: true },
  });
  if (!client) {
    return {
      allowed: false,
      reason: "Cliente não encontrado.",
      amount: null,
      clientId,
      sitePackageId,
      tenantId: null,
      space: null,
    };
  }

  const pkg = await getActiveSitePackageById(sitePackageId);
  if (!pkg) {
    return {
      allowed: false,
      reason: "Pacote indisponível para pagamento.",
      amount: null,
      clientId,
      sitePackageId,
      tenantId: null,
      space: null,
    };
  }

  // Já existe uma ativação (ContractedService) pra esta referência exata? Já
  // foi pago antes — não deixa gerar um segundo pagamento pro mesmo intent.
  // Também um pagamento já APROVADO para esta referência (webhook ainda não
  // processado): sem isso, duas tentativas simultâneas passavam as duas pelo
  // portão e geravam duas cobranças reais.
  const [alreadyPaid, approvedPayment] = await Promise.all([
    prisma.contractedService.findFirst({
      where: { clientId, sitePackageId, deletedAt: null },
      select: { id: true },
    }),
    prisma.payment.findFirst({
      where: {
        tenantId: TENANT_ID,
        reference: buildSitePackageCheckoutReference(clientId, sitePackageId),
        status: "approved",
      },
      select: { id: true },
    }),
  ]);
  if (alreadyPaid || approvedPayment) {
    return {
      allowed: false,
      reason: "Este pacote já foi contratado por este cliente.",
      amount: null,
      clientId,
      sitePackageId,
      tenantId: null,
      space: null,
    };
  }

  const amount = resolveSitePackagePrice(pkg);
  if (amount === null || amount <= 0) {
    return {
      allowed: false,
      reason: "Pacote sem preço configurado para checkout.",
      amount: null,
      clientId,
      sitePackageId,
      tenantId: null,
      space: null,
    };
  }
  return {
    allowed: true,
    reason: null,
    amount,
    clientId,
    sitePackageId,
    tenantId: pkg.tenantId,
    space: pkg.space,
  };
}

/**
 * Chamado pelo webhook do Mercado Pago quando um pagamento é aprovado —
 * ativa o cliente (`status=ACTIVE`) e registra o pacote contratado. NÃO cria
 * Deal/card de CRM (compra confirmada, não lead). Idempotente por
 * `paymentReference` (Payment.externalId/id) via createContractedService —
 * reprocessar o mesmo webhook não duplica a ativação nem o registro.
 */
export async function settleSitePackagePurchaseFromApprovedPayment(
  reference: string | null | undefined,
  paymentId: string | null,
): Promise<boolean> {
  const parsed = parseReference(reference);
  if (!parsed) return false;
  const { clientId, sitePackageId } = parsed;

  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId: TENANT_ID },
  });
  if (!client) return false;

  // Sem SitePackage (apagado entre a criação do pagamento e a aprovação) —
  // ainda assim ativa o cliente (o pagamento foi real), mas sem dados de
  // pacote pra registrar em ContractedService.
  const pkg = await prisma.sitePackage.findFirst({
    where: { id: sitePackageId, tenantId: TENANT_ID },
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
  });
  const amount = pkg ? resolveSitePackagePrice(pkg) : null;

  // Só LEAD/NEGOTIATION contam como 1ª ativação comercial (paridade com
  // promoteClientOnContractSignature / wonTransition). PAUSED/CANCELLED
  // podem ser reativados pelo pagamento, mas sem welcome.
  const shouldWelcome =
    client.status === "LEAD" || client.status === "NEGOTIATION";

  if (client.status !== "ACTIVE") {
    await prisma.client.update({
      where: { id: client.id },
      data: { status: "ACTIVE" },
    });
  }

  if (shouldWelcome) {
    const space = isSpaceId(client.space) ? client.space : DEFAULT_SPACE;
    await ensureClientWelcomeEmail({
      tenantId: TENANT_ID,
      space,
      clientId: client.id,
    });
  }

  if (pkg) {
    await createContractedService(
      {
        clientId: client.id,
        sitePackageId: pkg.id,
        serviceId: pkg.id,
        serviceName: pkg.name,
        price: amount,
        pricePeriod: pkg.pricePeriod,
        paymentReference: paymentId,
        origin: `Site > ${SITE_PACKAGE_CATEGORY_LABELS[pkg.category]} > ${pkg.name}`,
      },
      isSpaceId(pkg.space) ? pkg.space : DEFAULT_SPACE,
    );
  }
  return true;
}

export interface SitePackagePurchaseView {
  clientId: string;
  sitePackageId: string;
  amount: number;
  description: string;
  packageName: string;
  payerEmail: string | null;
  payerName: string | null;
}

/** Dados pra renderizar a página pública de checkout de um pacote
 *  (/pagamento/pacote/[sitePackageId]?c=<clientId>). `null` quando o cliente
 *  ou o pacote não existem, o pacote já foi comprado por este cliente, ou o
 *  pacote não tem preço resolvível — a página trata como 404. */
export async function getSitePackagePurchaseView(
  sitePackageId: string,
  clientId: string,
): Promise<SitePackagePurchaseView | null> {
  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId: TENANT_ID },
    select: {
      companyName: true,
      contactName: true,
      email: true,
    },
  });
  if (!client) return null;

  const pkg = await getActiveSitePackageById(sitePackageId);
  if (!pkg) return null;

  const alreadyPaid = await prisma.contractedService.findFirst({
    where: { clientId, sitePackageId, deletedAt: null },
    select: { id: true },
  });
  if (alreadyPaid) return null;

  const amount = resolveSitePackagePrice(pkg);
  if (amount === null || amount <= 0) return null;

  return {
    clientId,
    sitePackageId,
    amount,
    description: `${pkg.name} — LeadForge Digital`,
    packageName: pkg.name,
    // Documento e telefone NÃO voltam nesta view pública (a URL leva só o
    // clientId): o Brick os coleta no próprio formulário (PR 4E.1).
    payerEmail: client.email ?? null,
    payerName: client.contactName ?? client.companyName ?? null,
  };
}
