/**
 * Orquestra o formulário de captura de um "Combos Site": encontra/cria o
 * Client (dedupe), cria o Deal na etapa certa do pipeline (Checkout iniciado
 * / Teste 7 dias / etapa inicial padrão, conforme o ctaType do pacote) e
 * devolve o suficiente pro frontend seguir o fluxo (checkout Mercado Pago ou
 * redirect do trial).
 *
 * O preço gravado no Deal (`estimatedValue`) é SEMPRE o resolvido aqui no
 * backend (`resolveSitePackagePrice`, a partir do banco) — nunca um valor
 * vindo do payload do formulário (item 28 do briefing Combos Site).
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BadRequestError, NotFoundError } from "@/lib/api";
import { getDefaultPipeline } from "@/lib/crm/pipelines/repository";
import { findOrCreatePublicClient } from "@/lib/clientes/repository";
import {
  getActiveSitePackageById,
  resolveSitePackagePrice,
} from "./repository";
import { SITE_PACKAGE_CATEGORY_LABELS } from "./types";

const TENANT_ID = "leadforge";
const DEFAULT_TRIAL_DAYS = 7;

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
  pageUrl?: string;
  ip?: string;
  userAgent?: string;
}

export interface SitePackageLeadResult {
  clientId: string;
  dealId: string;
  ctaType: string;
  /** Preenchido só no fluxo TRIAL — o frontend segue pro link original do
   *  botão (fluxo já existente) depois do formulário. */
  redirectUrl: string | null;
  resolvedPrice: number | null;
}

async function findStageBySlug(pipelineId: string, slug: string) {
  return prisma.pipelineStage.findFirst({ where: { pipelineId, slug } });
}

async function findInitialStage(pipelineId: string) {
  return prisma.pipelineStage.findFirst({
    where: { pipelineId, isInitial: true },
  });
}

export async function submitSitePackageLead(
  input: SitePackageLeadInput,
): Promise<SitePackageLeadResult> {
  const pkg = await getActiveSitePackageById(input.sitePackageId);
  if (!pkg) throw new NotFoundError("Pacote não encontrado ou indisponível.");
  if (pkg.ctaType === "CUSTOM_URL") {
    throw new BadRequestError("Este pacote não usa formulário de captura.");
  }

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

  const pipeline = await getDefaultPipeline(TENANT_ID, space);
  const isTrial = pkg.ctaType === "TRIAL";
  const isCheckout = pkg.ctaType === "MERCADO_PAGO";
  const stage = isCheckout
    ? await findStageBySlug(pipeline.id, "checkout_iniciado")
    : isTrial
      ? await findStageBySlug(pipeline.id, "teste_7_dias")
      : await findInitialStage(pipeline.id);

  const now = new Date();
  const trialDays = pkg.trialDays ?? DEFAULT_TRIAL_DAYS;

  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `${categoryLabel}: ${pkg.name} — ${input.nome}`,
      clientId: client.id,
      stage: stage?.category ?? "NEW_LEAD",
      pipelineId: pipeline.id,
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
        : isCheckout
          ? "Aguardando confirmação do pagamento (Mercado Pago)"
          : `Entrar em contato pelo WhatsApp: ${input.whatsapp}`,
      metadata: {
        pageUrl: input.pageUrl ?? null,
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
      } as Prisma.InputJsonValue,
    },
  });

  return {
    clientId: client.id,
    dealId: deal.id,
    ctaType: pkg.ctaType,
    redirectUrl: isTrial ? pkg.destinationUrl : null,
    resolvedPrice,
  };
}
