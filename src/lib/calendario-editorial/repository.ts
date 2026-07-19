/**
 * Repositório do Calendário Editorial — persistência no PostgreSQL (Prisma).
 * Mesmo padrão de lib/clientes/repository.ts (soft delete, scoped por
 * tenantId/space via getActiveSpaceId).
 */

import { prisma } from "@/lib/prisma";
import type { ContentPost, ContentPostMedia } from "@prisma/client";
import { NotFoundError, BadRequestError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { getClient } from "@/lib/clientes/repository";
import { triggerAutomationsByType } from "@/lib/automacoes/repository";
import { POST_PUBLISH_AUTOMATION_TYPE } from "@/lib/automacoes/types";
import type { ContentPostDTO, ContentPostMediaDTO } from "./types";
import type {
  ContentPostCreateInput,
  ContentPostUpdateInput,
} from "./validation";

const TENANT_ID = "leadforge";

const mediaInclude = {
  media: { orderBy: { position: "asc" as const } },
};

type ContentPostWithMedia = ContentPost & { media: ContentPostMedia[] };

function toMediaDTO(m: ContentPostMedia): ContentPostMediaDTO {
  return {
    id: m.id,
    fileName: m.fileName,
    mimeType: m.mimeType,
    size: m.size,
    position: m.position,
    kind: m.mimeType.startsWith("video/") ? "video" : "image",
  };
}

function toDTO(p: ContentPostWithMedia): ContentPostDTO {
  return {
    id: p.id,
    clientId: p.clientId,
    date: p.date.toISOString().slice(0, 10),
    type: p.type,
    network: p.network,
    description: p.description,
    funnel: p.funnel,
    postType: p.postType,
    status: p.status,
    externalId: p.externalId,
    publishedAt: p.publishedAt ? p.publishedAt.toISOString() : null,
    publishError: p.publishError,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    media: p.media.map(toMediaDTO),
  };
}

function toDate(isoDay: string): Date {
  return new Date(`${isoDay}T00:00:00.000Z`);
}

/** Posts/reuniões de um cliente num mês (1-indexado). */
export async function listContentPosts(
  clientId: string,
  year: number,
  month: number,
): Promise<ContentPostDTO[]> {
  const space = await getActiveSpaceId();
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 1));

  const rows = await prisma.contentPost.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      clientId,
      deletedAt: null,
      date: { gte: start, lt: end },
    },
    orderBy: { date: "asc" },
    include: mediaInclude,
  });
  return rows.map(toDTO);
}

export async function createContentPost(
  clientId: string,
  input: ContentPostCreateInput,
): Promise<ContentPostDTO> {
  const space = await getActiveSpaceId();
  const client = await getClient(clientId);
  if (!client) throw new NotFoundError("Cliente não encontrado");

  const p = await prisma.contentPost.create({
    data: {
      tenantId: TENANT_ID,
      space,
      clientId,
      date: toDate(input.date),
      type: input.type,
      network: input.network || null,
      description: input.description || null,
      funnel: input.funnel || null,
      postType: input.postType || null,
      status: input.status,
    },
    include: mediaInclude,
  });
  return toDTO(p);
}

async function getContentPostOrThrow(id: string): Promise<ContentPost> {
  const space = await getActiveSpaceId();
  const p = await prisma.contentPost.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!p) throw new NotFoundError("Item do calendário não encontrado");
  return p;
}

export async function updateContentPost(
  id: string,
  input: ContentPostUpdateInput,
): Promise<ContentPostDTO> {
  await getContentPostOrThrow(id);

  const p = await prisma.contentPost.update({
    where: { id },
    data: {
      ...(input.date !== undefined ? { date: toDate(input.date) } : {}),
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.network !== undefined
        ? { network: input.network || null }
        : {}),
      ...(input.description !== undefined
        ? { description: input.description || null }
        : {}),
      ...(input.funnel !== undefined ? { funnel: input.funnel || null } : {}),
      ...(input.postType !== undefined
        ? { postType: input.postType || null }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    },
    include: mediaInclude,
  });
  return toDTO(p);
}

/** Soft delete: marca `deletedAt` (preserva o histórico). */
export async function deleteContentPost(id: string): Promise<void> {
  await getContentPostOrThrow(id);
  await prisma.contentPost.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

/** Confirma que o post existe (mesmo escopo tenant/space) — usado pelo módulo de mídia. */
export async function assertContentPostExists(id: string): Promise<void> {
  await getContentPostOrThrow(id);
}

// ---------------------------------------------------------------------------
// Publicação orgânica (Automação Fase 1)
// ---------------------------------------------------------------------------

/** Posts prontos para publicar (APROVADO) e já publicados (PUBLICADO). */
export async function listPublicacoes(clientId: string): Promise<{
  prontos: ContentPostDTO[];
  publicados: ContentPostDTO[];
}> {
  const space = await getActiveSpaceId();
  const rows = await prisma.contentPost.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      clientId,
      type: "POST",
      deletedAt: null,
      status: { in: ["APROVADO", "PUBLICADO"] },
    },
    orderBy: { date: "desc" },
    include: mediaInclude,
  });

  const prontos: ContentPostDTO[] = [];
  const publicados: ContentPostDTO[] = [];
  for (const r of rows) {
    const dto = toDTO(r);
    (dto.status === "PUBLICADO" ? publicados : prontos).push(dto);
  }
  return { prontos, publicados };
}

/**
 * Dispara a publicação orgânica de um post pelo motor N8N. Monta o payload com
 * o conteúdo, a mídia e as integrações CONECTADAS do cliente e aciona toda
 * automação ativa da categoria `post-publish`. O N8N publica e devolve o
 * resultado por /api/webhooks/n8n (type "post.published"). Retorna quantas
 * automações dispararam — 0 significa "nenhuma automação de publicação
 * configurada no N8N".
 */
export async function requestPublish(
  clientId: string,
  postId: string,
): Promise<{ triggered: number }> {
  const space = await getActiveSpaceId();
  const post = await prisma.contentPost.findFirst({
    where: {
      id: postId,
      tenantId: TENANT_ID,
      space,
      clientId,
      deletedAt: null,
    },
    include: mediaInclude,
  });
  if (!post) throw new NotFoundError("Post não encontrado");
  if (post.type !== "POST") {
    throw new BadRequestError("Apenas posts podem ser publicados.");
  }
  if (post.status === "RASCUNHO") {
    throw new BadRequestError("Aprove o post antes de publicar.");
  }

  const integrations = await prisma.clientIntegration.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      clientId,
      status: "CONNECTED",
      deletedAt: null,
    },
    select: { platform: true, externalId: true, externalName: true },
  });

  const dto = toDTO(post);
  const payload = {
    clientId,
    post: {
      id: dto.id,
      date: dto.date,
      network: dto.network,
      description: dto.description,
      funnel: dto.funnel,
      postType: dto.postType,
      media: dto.media.map((m) => ({
        id: m.id,
        fileName: m.fileName,
        mimeType: m.mimeType,
        kind: m.kind,
        // Rota interna (autenticada) — o acesso do N8N à mídia é finalizado na
        // etapa de configuração do N8N.
        url: `/api/painel/clientes/${clientId}/calendario/${dto.id}/midia/${m.id}`,
      })),
    },
    integrations,
  };

  // Limpa erro anterior ao tentar de novo (retry).
  await prisma.contentPost.update({
    where: { id: post.id },
    data: { publishError: null },
  });

  const triggered = await triggerAutomationsByType(
    space,
    POST_PUBLISH_AUTOMATION_TYPE,
    payload,
  );
  return { triggered };
}
