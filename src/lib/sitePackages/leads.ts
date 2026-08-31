/**
 * Orquestra o formulário de captura de um "Combos Site": encontra/cria o
 * Client (dedupe) e, conforme o ctaType do pacote:
 *  - TRIAL / CUSTOM_URL / PROPOSAL: cria um Deal na etapa certa do pipeline
 *    (Teste 7 dias / etapa inicial) — é um lead, precisa de acompanhamento
 *    comercial. Idempotente por (cliente, pacote) numa janela curta: um
 *    duplo-clique ou retry de rede não gera dois cards.
 *  - MERCADO_PAGO: NÃO cria Deal — é intenção de compra, não lead; o card de
 *    CRM só existiria se a compra não se completasse, o que este fluxo não
 *    modela hoje (ver [[lib/sitePackages/checkout]] para a ativação via
 *    webhook). Só o Client é preparado (dedupe) pro checkout que vem a seguir.
 *
 * O preço devolvido (`resolvedPrice`) é SEMPRE o resolvido aqui no backend
 * (`resolveSitePackagePrice`, a partir do banco) — nunca um valor vindo do
 * payload do formulário (item 28 do briefing Combos Site). No Deal,
 * `estimatedValue` congela esse valor no momento da criação.
 */

import { Prisma, type PipelineStage } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { NotFoundError } from "@/lib/api";
import { getDefaultPipeline } from "@/lib/crm/pipelines/repository";
import { findOrCreatePublicClient } from "@/lib/clientes/repository";
import {
  getActiveSitePackageById,
  resolveSitePackagePrice,
} from "./repository";
import { SITE_PACKAGE_CATEGORY_LABELS } from "./types";

const TENANT_ID = "leadforge";
const DEFAULT_TRIAL_DAYS = 7;
const DUPLICATE_WINDOW_MS = 5 * 60_000;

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
  /** `null` só no fluxo MERCADO_PAGO — não cria Deal/card de CRM. */
  dealId: string | null;
  ctaType: string;
  /** Preenchido nos fluxos TRIAL e CUSTOM_URL — o frontend segue pro link
   *  configurado no pacote depois do formulário. */
  redirectUrl: string | null;
  resolvedPrice: number | null;
  contentId: string;
  contentName: string;
}

async function findInitialStage(pipelineId: string) {
  return prisma.pipelineStage.findFirst({
    where: { pipelineId, isInitial: true },
  });
}

/**
 * Resolve uma etapa pelo slug SEM depender de `Pipeline.name` (nome é
 * editável pelo admin em Configurações > CRM > Pipelines — nunca deve virar
 * FK lógica; "Aquisição Digital" podia ser renomeado e este código pararia
 * de achar a etapa). Escopado por tenant+space+pipeline ativo, e exige
 * resultado NÃO AMBÍGUO: se mais de um pipeline ativo tiver uma etapa com
 * esse slug, falha fechado (retorna `null`, cai no fallback abaixo) em vez
 * de escolher uma arbitrariamente — mesmo princípio de "nunca heurística
 * por valor solto" já aplicado no financial gate do Deal.
 */
async function findUniqueActiveStageBySlug(
  tenantId: string,
  space: string,
  slug: string,
): Promise<{
  id: string;
  pipelineId: string;
  category: PipelineStage["category"];
} | null> {
  const matches = await prisma.pipelineStage.findMany({
    where: { slug, pipeline: { tenantId, space, active: true } },
    select: { id: true, pipelineId: true, category: true },
  });
  return matches.length === 1 ? matches[0] : null;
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

  // Mercado Pago: intenção de compra, não lead — nenhum Deal/card de CRM
  // aqui. O cliente já está pronto (dedupe acima) pro checkout que vem a
  // seguir; a ativação de verdade acontece em settleSitePackagePurchase...
  // (webhook), nunca neste passo de formulário.
  if (pkg.ctaType === "MERCADO_PAGO") {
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

  // Duplo-clique / retry de rede no mesmo formulário: reaproveita o Deal já
  // criado nos últimos minutos pro mesmo cliente+pacote em vez de duplicar o
  // card no CRM (§13 do briefing Combos Site).
  const recentDuplicate = await prisma.deal.findFirst({
    where: {
      tenantId: TENANT_ID,
      space,
      clientId: client.id,
      sitePackageId: pkg.id,
      stage: { notIn: ["WON", "LOST"] },
      createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
    },
    orderBy: { createdAt: "desc" },
  });
  if (recentDuplicate) {
    const existingMetadata =
      recentDuplicate.metadata &&
      typeof recentDuplicate.metadata === "object" &&
      !Array.isArray(recentDuplicate.metadata)
        ? (recentDuplicate.metadata as Record<string, unknown>)
        : {};
    const enrichedMetadata: Record<string, unknown> = {
      ...existingMetadata,
      marketingConsent: input.marketingConsent,
    };
    if (input.marketingConsent) {
      if (input.fbc && !enrichedMetadata.fbc) enrichedMetadata.fbc = input.fbc;
      if (input.fbp && !enrichedMetadata.fbp) enrichedMetadata.fbp = input.fbp;
    } else {
      delete enrichedMetadata.fbc;
      delete enrichedMetadata.fbp;
    }
    if (
      enrichedMetadata.marketingConsent !== existingMetadata.marketingConsent ||
      enrichedMetadata.fbc !== existingMetadata.fbc ||
      enrichedMetadata.fbp !== existingMetadata.fbp
    ) {
      await prisma.deal.update({
        where: { id: recentDuplicate.id },
        data: { metadata: enrichedMetadata as Prisma.InputJsonValue },
      });
    }
    return {
      clientId: client.id,
      dealId: recentDuplicate.id,
      ctaType: pkg.ctaType,
      redirectUrl: pkg.destinationUrl,
      resolvedPrice,
      contentId: pkg.id,
      contentName: pkg.name,
    };
  }

  const isTrial = pkg.ctaType === "TRIAL";
  // TRIAL vai pra "Teste 7 dias" — hoje isso é o pipeline "Aquisição
  // Digital", resolvido pelo slug (nunca pelo nome do pipeline). Se ainda
  // não existir pra este tenant+space (Space novo, ou nunca migrado),
  // degrada pro pipeline padrão (Prospecção) com a etapa inicial — mesma
  // rede de segurança que já existia antes da Fase 9.
  const trialStage = isTrial
    ? await findUniqueActiveStageBySlug(TENANT_ID, space, "teste_7_dias")
    : null;
  let resolvedPipelineId: string;
  let stage: { id: string; category: PipelineStage["category"] } | null;
  if (trialStage) {
    resolvedPipelineId = trialStage.pipelineId;
    stage = trialStage;
  } else {
    const pipeline = await getDefaultPipeline(TENANT_ID, space);
    resolvedPipelineId = pipeline.id;
    stage = isTrial ? null : await findInitialStage(pipeline.id);
  }

  const now = new Date();
  const trialDays = pkg.trialDays ?? DEFAULT_TRIAL_DAYS;

  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `${categoryLabel}: ${pkg.name} — ${input.nome}`,
      clientId: client.id,
      stage: stage?.category ?? "NEW_LEAD",
      pipelineId: resolvedPipelineId,
      stageId: stage?.id,
      estimatedValue: resolvedPrice ?? undefined,
      source: `Site (${categoryLabel})`,
      interest: pkg.name,
      sitePackageId: pkg.id,
      comboId: pkg.comboId,
      utmSource: input.utmSource,
      utmMedium: input.utmMedium,
      utmCampaign: input.utmCampaign,
      utmContent: input.utmContent,
      utmTerm: input.utmTerm,
      trialStartedAt: isTrial ? now : undefined,
      trialEndsAt: isTrial
        ? new Date(now.getTime() + trialDays * 86_400_000)
        : undefined,
      nextAction: isTrial
        ? `Acompanhar teste grátis de ${trialDays} dias (${pkg.name})`
        : pkg.ctaType === "CUSTOM_URL"
          ? `Acompanhar lead redirecionado (${pkg.name})`
          : `Entrar em contato pelo WhatsApp: ${input.whatsapp}`,
      metadata: {
        pageUrl: input.pageUrl ?? null,
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
        marketingConsent: input.marketingConsent,
        fbc: input.marketingConsent ? (input.fbc ?? null) : null,
        fbp: input.marketingConsent ? (input.fbp ?? null) : null,
      } as Prisma.InputJsonValue,
    },
  });

  return {
    clientId: client.id,
    dealId: deal.id,
    ctaType: pkg.ctaType,
    redirectUrl:
      isTrial || pkg.ctaType === "CUSTOM_URL" ? pkg.destinationUrl : null,
    resolvedPrice,
    contentId: pkg.id,
    contentName: pkg.name,
  };
}
