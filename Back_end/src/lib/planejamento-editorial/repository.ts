/**
 * Repositório do Planejamento Editorial IA — persistência no PostgreSQL
 * (Prisma). Mesmo padrão de `calendario-editorial/repository.ts` (soft
 * delete, escopo por tenantId/space via `getActiveSpaceId()`). Sem teste
 * unitário próprio — mesma convenção do módulo que reaproveita (verificado
 * por typecheck/build/smoke test manual).
 */

import { prisma } from "@backend/lib/prisma";
import { Prisma } from "@prisma/client";
import type {
  EditorialPlan,
  EditorialPlanItem,
  ClientDocument,
} from "@prisma/client";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getClient } from "@backend/lib/clientes/repository";
import {
  computeNextPlanVersion,
  mapPlanItemStatusToContentPostStatus,
} from "./status-mapping";
import { contractContentQuotasSchema } from "./validation";
import type {
  ClientDocumentDTO,
  ContentQuotas,
  EditorialPlanDTO,
  EditorialPlanItemDTO,
} from "./types";
import type { ConfirmPlanInput as ConfirmPlanInputT } from "./validation";

const TENANT_ID = "leadforge";

// ---------------------------------------------------------------------------
// Mapeadores
// ---------------------------------------------------------------------------

function toItemDTO(item: EditorialPlanItem): EditorialPlanItemDTO {
  return {
    id: item.id,
    planId: item.planId,
    clientId: item.clientId,
    date: item.date.toISOString().slice(0, 10),
    time: item.time ?? undefined,
    format: item.format,
    channel: item.channel,
    pillar: item.pillar,
    objective: item.objective ?? undefined,
    title: item.title,
    summary: item.summary ?? undefined,
    captionIdea: item.captionIdea ?? undefined,
    cta: item.cta ?? undefined,
    visualDirection: item.visualDirection ?? undefined,
    targetAudience: item.targetAudience ?? undefined,
    hashtags: item.hashtags,
    seasonalDateId: item.seasonalDateId ?? undefined,
    seasonalDateName: item.seasonalDateName ?? undefined,
    isContracted: item.isContracted,
    status: item.status,
    designerNotes: item.designerNotes ?? undefined,
    socialMediaNotes: item.socialMediaNotes ?? undefined,
    scriptSummary: item.scriptSummary ?? undefined,
    reelHook: item.reelHook ?? undefined,
    reelStructure: item.reelStructure ?? undefined,
    reelScenes:
      (item.reelScenes as unknown as EditorialPlanItemDTO["reelScenes"]) ??
      undefined,
    reelDurationSeconds: item.reelDurationSeconds ?? undefined,
    reelCta: item.reelCta ?? undefined,
    storyFrameCount: item.storyFrameCount ?? undefined,
    storyFrames:
      (item.storyFrames as unknown as EditorialPlanItemDTO["storyFrames"]) ??
      undefined,
    manuallyAdded: item.manuallyAdded,
    position: item.position,
    assigneeId: item.assigneeId ?? undefined,
    assigneeName: item.assigneeName ?? undefined,
    relatedProduct: item.relatedProduct ?? undefined,
    productionDeadline: item.productionDeadline
      ? item.productionDeadline.toISOString().slice(0, 10)
      : undefined,
    approvalDeadline: item.approvalDeadline
      ? item.approvalDeadline.toISOString().slice(0, 10)
      : undefined,
    contentPostId: item.contentPostId,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

function toPlanDTO(
  plan: EditorialPlan & { items: EditorialPlanItem[] },
): EditorialPlanDTO {
  return {
    id: plan.id,
    clientId: plan.clientId,
    year: plan.year,
    month: plan.month,
    version: plan.version,
    status: plan.status,
    generationMode: plan.generationMode,
    quotas: plan.quotas as unknown as ContentQuotas,
    strategicSummary: plan.strategicSummary,
    contractedServiceId: plan.contractedServiceId,
    createdAt: plan.createdAt.toISOString(),
    updatedAt: plan.updatedAt.toISOString(),
    items: plan.items
      .filter((i) => !i.deletedAt)
      .sort((a, b) => a.position - b.position)
      .map(toItemDTO),
  };
}

function extractDetailLevel(
  formatOptions: Prisma.JsonValue | null,
): "resumido" | "detalhado" | null {
  if (
    formatOptions &&
    typeof formatOptions === "object" &&
    !Array.isArray(formatOptions)
  ) {
    const level = (formatOptions as Record<string, unknown>).detailLevel;
    if (level === "resumido" || level === "detalhado") return level;
  }
  return null;
}

function toDocumentDTO(
  doc: ClientDocument,
  createdByName?: string | null,
): ClientDocumentDTO {
  return {
    id: doc.id,
    clientId: doc.clientId,
    kind: doc.kind,
    planId: doc.planId,
    fileName: doc.fileName,
    mimeType: doc.mimeType,
    size: doc.size,
    version: doc.version,
    supersedesId: doc.supersedesId,
    generatedAt: doc.generatedAt.toISOString(),
    createdById: doc.createdById,
    createdByName: createdByName ?? null,
    detailLevel: extractDetailLevel(doc.formatOptions),
  };
}

const planInclude = { items: true } satisfies Prisma.EditorialPlanInclude;

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

/** Quantidades contratadas ativas do cliente, se houver (nunca inventa — `null` quando não configurado). */
export async function getActiveContractQuotas(clientId: string): Promise<{
  quotas: Partial<ContentQuotas> | null;
  contractedServiceId: string | null;
}> {
  const space = await getActiveSpaceId();
  const now = new Date();

  const contract = await prisma.contract.findFirst({
    where: {
      tenantId: TENANT_ID,
      space,
      clientId,
      status: "SIGNED",
      startDate: { lte: now },
      endDate: { gte: now },
      deletedAt: null,
    },
    orderBy: { startDate: "desc" },
  });
  if (!contract) return { quotas: null, contractedServiceId: null };

  const service = await prisma.contractedService.findFirst({
    where: {
      tenantId: TENANT_ID,
      space,
      clientId,
      contractId: contract.id,
      contentQuotas: { not: Prisma.JsonNull },
      deletedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });
  if (!service?.contentQuotas)
    return { quotas: null, contractedServiceId: null };

  const parsed = contractContentQuotasSchema.safeParse(service.contentQuotas);
  if (!parsed.success) return { quotas: null, contractedServiceId: service.id };

  return { quotas: parsed.data, contractedServiceId: service.id };
}

/** Plano `ATUAL` do cliente pro ano/mês, ou `null`. */
export async function getCurrentPlan(
  clientId: string,
  year: number,
  month: number,
): Promise<EditorialPlanDTO | null> {
  const space = await getActiveSpaceId();
  const plan = await prisma.editorialPlan.findFirst({
    where: {
      tenantId: TENANT_ID,
      space,
      clientId,
      year,
      month,
      status: "ATUAL",
      deletedAt: null,
    },
    include: planInclude,
  });
  return plan ? toPlanDTO(plan) : null;
}

export async function getPlanById(planId: string): Promise<EditorialPlanDTO> {
  const space = await getActiveSpaceId();
  const plan = await prisma.editorialPlan.findFirst({
    where: { id: planId, tenantId: TENANT_ID, space, deletedAt: null },
    include: planInclude,
  });
  if (!plan) throw new NotFoundError("Planejamento não encontrado");
  return toPlanDTO(plan);
}

// ---------------------------------------------------------------------------
// Confirmação (transação)
// ---------------------------------------------------------------------------

interface ContentPostCreateData {
  tenantId: string;
  space: string;
  clientId: string;
  date: Date;
  type: "POST";
  network: string;
  description: string;
  postType: string;
  status: "RASCUNHO" | "APROVADO" | "PUBLICADO";
  createdById: string | null;
}

const POST_TYPE_BY_FORMAT: Record<string, string> = {
  POST_FEED: "Feed",
  CARROSSEL: "Carrossel",
  REELS: "Reels",
  STORY: "Stories",
};

function toDate(isoDay: string): Date {
  return new Date(`${isoDay}T00:00:00.000Z`);
}

function buildContentPostDescription(
  item: ConfirmPlanInputT["items"][number],
): string {
  const parts = [
    item.title,
    item.summary,
    item.captionIdea,
    item.cta ? `CTA: ${item.cta}` : null,
  ];
  return parts.filter(Boolean).join("\n\n").slice(0, 2000);
}

function toContentPostCreate(
  item: ConfirmPlanInputT["items"][number],
  clientId: string,
  tenantId: string,
  space: string,
  userId: string | undefined,
): ContentPostCreateData {
  return {
    tenantId,
    space,
    clientId,
    date: toDate(item.date),
    type: "POST",
    network: item.channel,
    description: buildContentPostDescription(item),
    postType: POST_TYPE_BY_FORMAT[item.format] ?? "Outro",
    status: mapPlanItemStatusToContentPostStatus(item.status),
    createdById: userId ?? null,
  };
}

export interface ConfirmPlanResult {
  plan: EditorialPlanDTO;
  keptFromPreviousCount: number;
}

/**
 * Grava o plano + itens em UMA transação, com compare-and-swap contra corrida
 * (ver `expectedCurrentPlanId`) — a trava de última instância é o índice
 * único parcial `EditorialPlan_current_period_key` no banco. Modo
 * "substituir" preserva itens já Aprovados/Publicados do plano anterior
 * (nunca apaga trabalho de produção real por engano).
 */
export async function confirmPlanTransaction(
  clientId: string,
  input: ConfirmPlanInputT,
  userId: string | undefined,
): Promise<ConfirmPlanResult> {
  const space = await getActiveSpaceId();
  const client = await getClient(clientId);
  if (!client) throw new NotFoundError("Cliente não encontrado");

  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.editorialPlan.findFirst({
      where: {
        tenantId: TENANT_ID,
        space,
        clientId,
        year: input.year,
        month: input.month,
        status: "ATUAL",
        deletedAt: null,
      },
      include: { items: true },
    });

    if ((current?.id ?? null) !== input.expectedCurrentPlanId) {
      throw new ConflictError(
        "Outro planejamento foi salvo para este período enquanto você revisava. Recarregue e tente de novo.",
      );
    }
    if (input.mode === "abrir_existente") {
      throw new BadRequestError(
        "Modo inválido para confirmação — abra o planejamento existente em vez de gerar um novo.",
      );
    }
    if (
      (input.mode === "complementar" || input.mode === "substituir") &&
      !current
    ) {
      throw new ConflictError(
        "Não há planejamento existente para complementar ou substituir — gere um novo.",
      );
    }
    // Nunca mistura os dois modos dentro do mesmo plano — "complementar" com IA
    // um plano feito por regras (ou vice-versa) sempre vira "nova versão".
    if (
      input.mode === "complementar" &&
      current &&
      current.generationMode !== input.generationMode
    ) {
      throw new ConflictError(
        `Este planejamento foi criado ${current.generationMode === "AI" ? "com IA" : "sem IA"} — para complementar com um modo diferente, crie uma nova versão.`,
      );
    }

    let keptFromPreviousCount = 0;

    if (
      current &&
      (input.mode === "nova_versao" || input.mode === "substituir")
    ) {
      await tx.editorialPlan.update({
        where: { id: current.id },
        data: { status: "HISTORICO" },
      });

      if (input.mode === "substituir") {
        const removableItems = current.items.filter(
          (i) =>
            !i.deletedAt &&
            i.contentPostId &&
            i.status !== "APROVADO" &&
            i.status !== "AGENDADO" &&
            i.status !== "PUBLICADO",
        );
        const keepableItems = current.items.filter(
          (i) =>
            !i.deletedAt &&
            i.contentPostId &&
            (i.status === "APROVADO" ||
              i.status === "AGENDADO" ||
              i.status === "PUBLICADO"),
        );
        keptFromPreviousCount = keepableItems.length;

        const contentPostIds = removableItems
          .map((i) => i.contentPostId)
          .filter((id): id is string => Boolean(id));
        if (contentPostIds.length > 0) {
          // Só remove ContentPost ainda RASCUNHO — nunca Aprovado/Publicado (mesma
          // regra checada acima ao separar removableItems, reforçada aqui contra
          // um status divergente entre EditorialPlanItem e ContentPost).
          await tx.contentPost.updateMany({
            where: {
              id: { in: contentPostIds },
              status: "RASCUNHO",
              deletedAt: null,
            },
            data: { deletedAt: new Date() },
          });
          await tx.editorialPlanItem.updateMany({
            where: { id: { in: removableItems.map((i) => i.id) } },
            data: { deletedAt: new Date() },
          });
        }
      }
    }

    const generationRun = {
      runAt: new Date().toISOString(),
      ...input.generationRun,
    };

    const plan =
      input.mode === "complementar" && current
        ? await tx.editorialPlan.update({
            where: { id: current.id },
            data: {
              quotas: input.quotas as unknown as Prisma.InputJsonValue,
              generationParameters: {
                runs: [
                  ...((
                    current.generationParameters as { runs?: unknown[] } | null
                  )?.runs ?? []),
                  generationRun,
                ],
              } as unknown as Prisma.InputJsonValue,
              strategicSummary:
                input.strategicSummary ?? current.strategicSummary,
            },
            include: { items: true },
          })
        : await tx.editorialPlan.create({
            data: {
              tenantId: TENANT_ID,
              space,
              clientId,
              year: input.year,
              month: input.month,
              version: computeNextPlanVersion(current?.version),
              status: "ATUAL",
              generationMode: input.generationMode,
              quotas: input.quotas as unknown as Prisma.InputJsonValue,
              generationParameters: {
                runs: [generationRun],
              } as unknown as Prisma.InputJsonValue,
              strategicSummary: input.strategicSummary ?? null,
              contractedServiceId: input.contractedServiceId ?? null,
              createdById: userId ?? null,
            },
            include: { items: true },
          });

    const createdItems: EditorialPlanItem[] = [];
    let position = 0;
    for (const item of input.items) {
      const contentPost = await tx.contentPost.create({
        data: toContentPostCreate(item, clientId, TENANT_ID, space, userId),
      });
      const planItem = await tx.editorialPlanItem.create({
        data: {
          tenantId: TENANT_ID,
          space,
          planId: plan.id,
          clientId,
          date: toDate(item.date),
          time: item.time ?? null,
          format: item.format,
          channel: item.channel,
          pillar: item.pillar,
          objective: item.objective ?? null,
          title: item.title,
          summary: item.summary ?? null,
          captionIdea: item.captionIdea ?? null,
          cta: item.cta ?? null,
          visualDirection: item.visualDirection ?? null,
          targetAudience: item.targetAudience ?? null,
          hashtags: item.hashtags,
          seasonalDateId: item.seasonalDateId ?? null,
          seasonalDateName: item.seasonalDateName ?? null,
          isContracted: item.isContracted,
          status: item.status,
          designerNotes: item.designerNotes ?? null,
          socialMediaNotes: item.socialMediaNotes ?? null,
          scriptSummary: item.scriptSummary ?? null,
          reelHook: item.reelHook ?? null,
          reelStructure: item.reelStructure ?? null,
          reelScenes: (item.reelScenes as Prisma.InputJsonValue) ?? undefined,
          reelDurationSeconds: item.reelDurationSeconds ?? null,
          reelCta: item.reelCta ?? null,
          storyFrameCount: item.storyFrameCount ?? null,
          storyFrames: (item.storyFrames as Prisma.InputJsonValue) ?? undefined,
          manuallyAdded: item.manuallyAdded,
          position: position++,
          assigneeId: item.assigneeId ?? null,
          assigneeName: item.assigneeName ?? null,
          relatedProduct: item.relatedProduct ?? null,
          productionDeadline: item.productionDeadline
            ? toDate(item.productionDeadline)
            : null,
          approvalDeadline: item.approvalDeadline
            ? toDate(item.approvalDeadline)
            : null,
          contentPostId: contentPost.id,
          createdById: userId ?? null,
        },
      });
      createdItems.push(planItem);
    }

    const finalPlan = await tx.editorialPlan.findUniqueOrThrow({
      where: { id: plan.id },
      include: planInclude,
    });

    return { plan: toPlanDTO(finalPlan), keptFromPreviousCount };
  });

  return result;
}

// ---------------------------------------------------------------------------
// Documentos (área "Arquivos" do cliente)
// ---------------------------------------------------------------------------

export interface CreateClientDocumentInput {
  clientId: string;
  kind: string;
  planId?: string;
  fileName: string;
  filePath: string;
  mimeType: string;
  size: number;
  formatOptions?: unknown;
  createdById?: string;
  /** Documento anterior sendo substituído por esta nova versão (mesmo `kind`+`planId`). */
  supersedesId?: string;
  /** Versão já calculada (ex.: via `computeNextDocumentVersion`, usada pro nome de arquivo antes de salvar) — evita recalcular. Se omitido, calcula como antes. */
  version?: number;
}

/**
 * Próxima versão de um documento (1 se `supersedesId` ausente, senão
 * `anterior + 1`). Extraído de `createClientDocument` pra poder ser chamado
 * ANTES de salvar o arquivo em disco — o nome de arquivo amigável precisa da
 * versão (ver `buildPlanDocumentFileName`), que só existia depois do
 * `saveUpload` na versão anterior deste fluxo.
 */
export async function computeNextDocumentVersion(
  clientId: string,
  supersedesId?: string,
): Promise<number> {
  if (!supersedesId) return 1;
  const space = await getActiveSpaceId();
  const previous = await prisma.clientDocument.findFirst({
    where: { id: supersedesId, tenantId: TENANT_ID, space, clientId },
    select: { version: true },
  });
  return (previous?.version ?? 0) + 1;
}

export async function createClientDocument(
  input: CreateClientDocumentInput,
): Promise<ClientDocumentDTO> {
  const space = await getActiveSpaceId();
  const client = await getClient(input.clientId);
  if (!client) throw new NotFoundError("Cliente não encontrado");

  const version =
    input.version ??
    (await computeNextDocumentVersion(input.clientId, input.supersedesId));

  const doc = await prisma.clientDocument.create({
    data: {
      tenantId: TENANT_ID,
      space,
      clientId: input.clientId,
      kind: input.kind,
      planId: input.planId ?? null,
      fileName: input.fileName,
      filePath: input.filePath,
      mimeType: input.mimeType,
      size: input.size,
      version,
      supersedesId: input.supersedesId ?? null,
      formatOptions:
        (input.formatOptions as Prisma.InputJsonValue) ?? undefined,
      createdById: input.createdById ?? null,
    },
  });
  return toDocumentDTO(doc);
}

export async function listClientDocuments(
  clientId: string,
): Promise<ClientDocumentDTO[]> {
  const space = await getActiveSpaceId();
  const docs = await prisma.clientDocument.findMany({
    where: { tenantId: TENANT_ID, space, clientId, deletedAt: null },
    orderBy: { createdAt: "desc" },
  });

  const authorIds = [
    ...new Set(
      docs.map((d) => d.createdById).filter((id): id is string => Boolean(id)),
    ),
  ];
  const authors = authorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: authorIds } },
        select: { id: true, name: true },
      })
    : [];
  const authorNameById = new Map(authors.map((a) => [a.id, a.name]));

  return docs.map((doc) =>
    toDocumentDTO(
      doc,
      doc.createdById ? authorNameById.get(doc.createdById) : null,
    ),
  );
}

export async function getClientDocumentOrThrow(
  clientId: string,
  docId: string,
): Promise<ClientDocument> {
  const space = await getActiveSpaceId();
  const doc = await prisma.clientDocument.findFirst({
    where: { id: docId, tenantId: TENANT_ID, space, clientId, deletedAt: null },
  });
  if (!doc) throw new NotFoundError("Documento não encontrado");
  return doc;
}
