/**
 * Ingestão de dados vindos do N8N (o motor de automação) — a porta de ENTRADA
 * das automações. O N8N faz POST em /api/webhooks/n8n com { type, clientId,
 * payload } e este módulo roteia por `type` e persiste o resultado. Ex.: uma
 * métrica de campanha vira uma linha de AdDailyEntry e o KPI da aba Tráfego
 * recomputa sozinho (KPIs não são armazenados — ver lib/campanhas/kpis.ts).
 *
 * Roda SEM cookie de sessão (a rota autentica por N8N_INGEST_SECRET). Nada
 * aqui pode depender de getActiveSpaceId(); o cliente/campanha é resolvido pelo
 * id recebido. Nunca importar no navegador.
 */
import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";

const TENANT_ID = "leadforge";

/** Converte "YYYY-MM-DD" em Date à meia-noite UTC (coluna @db.Date). */
function toUtcDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

// ---------------------------------------------------------------------------
// ad.metrics — métrica diária de uma campanha (Meta/Google Ads)
// Idempotente: o upsert é chaveado por (campaignId, date), então o retry do
// N8N com o mesmo dia sobrescreve em vez de duplicar.
// ---------------------------------------------------------------------------
const adMetricsSchema = z.object({
  campaignId: z.string().min(1, "campaignId é obrigatório"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date deve ser YYYY-MM-DD"),
  spend: z.number().min(0).default(0),
  impressions: z.number().int().min(0).default(0),
  clicks: z.number().int().min(0).default(0),
  visits: z.number().int().min(0).default(0),
  carts: z.number().int().min(0).default(0),
  conversions: z.number().int().min(0).default(0),
  conversionValue: z.number().min(0).default(0),
  costOfSales: z.number().min(0).default(0),
});

async function handleAdMetrics(clientId: string, raw: unknown) {
  const p = adMetricsSchema.parse(raw);

  // A campanha precisa existir E pertencer ao cliente do envelope (evita que um
  // payload aponte pra campanha de outro cliente).
  const campaign = await prisma.adCampaign.findFirst({
    where: { id: p.campaignId, tenantId: TENANT_ID, clientId, deletedAt: null },
    select: { id: true, platform: true },
  });
  if (!campaign) {
    throw new NotFoundError("Campanha não encontrada para este cliente");
  }

  const date = toUtcDate(p.date);
  const data = {
    spend: p.spend,
    impressions: p.impressions,
    clicks: p.clicks,
    visits: p.visits,
    carts: p.carts,
    conversions: p.conversions,
    conversionValue: p.conversionValue,
    costOfSales: p.costOfSales,
  };
  await prisma.adDailyEntry.upsert({
    where: { campaignId_date: { campaignId: campaign.id, date } },
    create: { campaignId: campaign.id, date, ...data },
    update: data,
  });

  // Marca a integração da plataforma como sincronizada agora (feedback de saúde
  // na aba Integrações). AdPlatform.GOOGLE → GOOGLE_ADS; FACEBOOK → META_ADS.
  const platform = campaign.platform === "GOOGLE" ? "GOOGLE_ADS" : "META_ADS";
  await prisma.clientIntegration.updateMany({
    where: { clientId, platform, deletedAt: null },
    data: { lastSyncAt: new Date(), lastError: null, status: "CONNECTED" },
  });

  return { type: "ad.metrics", campaignId: campaign.id, date: p.date };
}

// ---------------------------------------------------------------------------
// post.published — retorno da publicação orgânica (Facebook/IG/Google Negócio)
// Idempotente: reprocessar o mesmo post só reescreve os mesmos campos.
// ---------------------------------------------------------------------------
const postPublishedSchema = z.object({
  postId: z.string().min(1, "postId é obrigatório"),
  externalId: z.string().max(255).optional(),
  // ISO 8601; default = agora (momento em que o N8N confirmou).
  publishedAt: z.string().datetime().optional(),
  // Se vier, a publicação FALHOU: grava o erro e mantém APROVADO (permite retry).
  error: z.string().max(1000).optional(),
});

async function handlePostPublished(clientId: string, raw: unknown) {
  const p = postPublishedSchema.parse(raw);

  const post = await prisma.contentPost.findFirst({
    where: {
      id: p.postId,
      tenantId: TENANT_ID,
      clientId,
      deletedAt: null,
    },
    select: { id: true },
  });
  if (!post) throw new NotFoundError("Post não encontrado para este cliente");

  if (p.error) {
    await prisma.contentPost.update({
      where: { id: post.id },
      data: { publishError: p.error },
    });
    return { type: "post.published", postId: post.id, ok: false };
  }

  await prisma.contentPost.update({
    where: { id: post.id },
    data: {
      status: "PUBLICADO",
      externalId: p.externalId ?? null,
      publishedAt: p.publishedAt ? new Date(p.publishedAt) : new Date(),
      publishError: null,
    },
  });
  return { type: "post.published", postId: post.id, ok: true };
}

// ---------------------------------------------------------------------------
// campaign.created — retorno da criação da campanha paga (SEMPRE pausada).
// O N8N devolve o id da campanha na plataforma; a campanha fica aguardando
// aprovação/ativação manual (PENDING_APPROVAL).
// ---------------------------------------------------------------------------
const campaignCreatedSchema = z.object({
  campaignId: z.string().min(1, "campaignId é obrigatório"),
  externalId: z.string().max(255).optional(),
  error: z.string().max(1000).optional(),
});

async function handleCampaignCreated(clientId: string, raw: unknown) {
  const p = campaignCreatedSchema.parse(raw);

  const campaign = await prisma.adCampaign.findFirst({
    where: {
      id: p.campaignId,
      tenantId: TENANT_ID,
      clientId,
      deletedAt: null,
    },
    select: { id: true },
  });
  if (!campaign) {
    throw new NotFoundError("Campanha não encontrada para este cliente");
  }

  if (p.error) {
    await prisma.adCampaign.update({
      where: { id: campaign.id },
      data: { lifecycleError: p.error },
    });
    return { type: "campaign.created", campaignId: campaign.id, ok: false };
  }

  await prisma.adCampaign.update({
    where: { id: campaign.id },
    data: {
      externalId: p.externalId ?? null,
      lifecycle: "PENDING_APPROVAL",
      lifecycleError: null,
    },
  });
  return { type: "campaign.created", campaignId: campaign.id, ok: true };
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

/** Tipos de evento aceitos hoje. */
export const N8N_EVENT_TYPES = [
  "ad.metrics",
  "post.published",
  "campaign.created",
] as const;
export type N8nEventType = (typeof N8N_EVENT_TYPES)[number];

const envelopeSchema = z.object({
  type: z.string().min(1, "type é obrigatório"),
  clientId: z.string().min(1, "clientId é obrigatório"),
  // Reservado pra deduplicação explícita quando o tipo não tiver chave natural.
  idempotencyKey: z.string().optional(),
  payload: z.unknown(),
});

/**
 * Ponto de entrada único do webhook. Valida o envelope, garante que o cliente
 * existe e roteia pro handler do tipo. Lança ZodError/NotFound/BadRequest —
 * todos mapeados por handleApiError na rota.
 */
export async function handleN8nIngest(body: unknown) {
  const env = envelopeSchema.parse(body);

  const client = await prisma.client.findFirst({
    where: { id: env.clientId, tenantId: TENANT_ID, deletedAt: null },
    select: { id: true },
  });
  if (!client) throw new NotFoundError("Cliente não encontrado");

  switch (env.type) {
    case "ad.metrics":
      return handleAdMetrics(env.clientId, env.payload);
    case "post.published":
      return handlePostPublished(env.clientId, env.payload);
    case "campaign.created":
      return handleCampaignCreated(env.clientId, env.payload);
    default:
      throw new BadRequestError(
        `Tipo de evento não suportado: "${env.type}". Suportados: ${N8N_EVENT_TYPES.join(", ")}.`,
      );
  }
}
