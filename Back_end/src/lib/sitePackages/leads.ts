/**
 * Orquestra o formulário de captura de um "Combos Site": encontra/cria o
 * Client (dedupe) e delega a `startAcquisition` (`lib/crm/start-acquisition`)
 * a criação idempotente do Deal, conforme o ctaType do pacote:
 *  - TRIAL: Deal em "Teste 7 dias" + marco/boas-vindas do ciclo de vida;
 *  - CUSTOM_URL / PROPOSAL: Deal na etapa inicial do funil padrão (lead que
 *    precisa de acompanhamento comercial);
 *  - MERCADO_PAGO: com a trava `SELF_SERVICE_CHECKOUT_ENABLED` ligada (PR 4E),
 *    Deal em "Checkout iniciado" (Aquisição Digital) — o pagamento nasce como
 *    Invoice no passo de pagamento. Com a trava desligada (padrão), segue o
 *    legado: NÃO cria Deal, só prepara o Client para o checkout por
 *    `sitepkgcheckout:` (ver [[lib/sitePackages/checkout]]).
 *
 * O preço devolvido (`resolvedPrice`) é SEMPRE o resolvido aqui no backend
 * (`resolveSitePackagePrice`, a partir do banco) — nunca um valor vindo do
 * payload do formulário (item 28 do briefing Combos Site). No Deal,
 * `estimatedValue` e `metadata.purchase` congelam esse valor.
 */

import { NotFoundError } from "@backend/lib/api";
import { findOrCreatePublicClient } from "@backend/lib/clientes/repository";
import { buildAcquisitionAttribution } from "@backend/lib/crm/acquisition-attribution";
import {
  startAcquisition,
  type AcquisitionMode,
} from "@backend/lib/crm/start-acquisition";
import { selfServiceCheckoutEnabled } from "@backend/lib/checkout/flag";
import {
  getActiveSitePackageById,
  resolveSitePackagePrice,
} from "./repository";
import { SITE_PACKAGE_CATEGORY_LABELS } from "./types";

const TENANT_ID = "leadforge";

export interface SitePackageLeadInput {
  sitePackageId: string;
  nome: string;
  whatsapp: string;
  email: string;
  personType: "PF" | "PJ";
  cpfCnpj: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  fbc?: string;
  fbp?: string;
  pageUrl?: string;
  ip?: string;
  userAgent?: string;
  marketingConsent: boolean;
}

export interface SitePackageLeadResult {
  clientId: string;
  /** `null` no fluxo MERCADO_PAGO legado (trava do 4E desligada). */
  dealId: string | null;
  ctaType: string;
  /** Preenchido nos fluxos TRIAL e CUSTOM_URL — o frontend segue pro link
   *  configurado no pacote depois do formulário. */
  redirectUrl: string | null;
  resolvedPrice: number | null;
  contentId: string;
  contentName: string;
}

export async function submitSitePackageLead(
  input: SitePackageLeadInput,
): Promise<SitePackageLeadResult> {
  const pkg = await getActiveSitePackageById(input.sitePackageId);
  if (!pkg) throw new NotFoundError("Pacote não encontrado ou indisponível.");

  const resolvedPrice = resolveSitePackagePrice(pkg);
  const space = pkg.space;
  const categoryLabel = SITE_PACKAGE_CATEGORY_LABELS[pkg.category];

  const { client } = await findOrCreatePublicClient({
    nome: input.nome,
    whatsapp: input.whatsapp,
    email: input.email,
    personType: input.personType,
    cpfCnpj: input.cpfCnpj,
    space,
  });

  // Compra direta legada: intenção de compra, não lead — nenhum Deal aqui.
  if (pkg.ctaType === "MERCADO_PAGO" && !selfServiceCheckoutEnabled()) {
    return {
      clientId: client.id,
      dealId: null,
      ctaType: pkg.ctaType,
      redirectUrl: null,
      resolvedPrice,
      contentId: pkg.id,
      contentName: pkg.name,
    };
  }

  const mode: AcquisitionMode =
    pkg.ctaType === "TRIAL"
      ? "TRIAL"
      : pkg.ctaType === "MERCADO_PAGO"
        ? "DIRECT"
        : "LEAD";

  const acquisition = await startAcquisition({
    tenantId: TENANT_ID,
    space,
    client: {
      id: client.id,
      name: input.nome,
      whatsapp: input.whatsapp,
    },
    pkg,
    mode,
    // UTM chega do navegador: sanitizado e normalizado no servidor (4E.2).
    attribution: buildAcquisitionAttribution({
      utmSource: input.utmSource,
      utmMedium: input.utmMedium,
      utmCampaign: input.utmCampaign,
      utmContent: input.utmContent,
      utmTerm: input.utmTerm,
    }),
    sourceLabel: `Site (${categoryLabel})`,
    consent: {
      marketingConsent: input.marketingConsent,
      fbc: input.fbc,
      fbp: input.fbp,
      pageUrl: input.pageUrl,
      ip: input.ip,
      userAgent: input.userAgent,
    },
  });

  return {
    clientId: client.id,
    dealId: acquisition.dealId,
    ctaType: pkg.ctaType,
    redirectUrl:
      mode === "TRIAL" || pkg.ctaType === "CUSTOM_URL"
        ? pkg.destinationUrl
        : null,
    resolvedPrice,
    contentId: pkg.id,
    contentName: pkg.name,
  };
}
