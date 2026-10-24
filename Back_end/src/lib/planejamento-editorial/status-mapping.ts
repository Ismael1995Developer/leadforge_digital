/**
 * Mapeamentos puros usados na confirmação do plano — isolados do
 * `repository.ts` de propósito (não importa `@backend/lib/prisma`, fica testável
 * sem banco).
 */

import type { EditorialPlanItemStatus } from "./types";

/** `ContentPostStatus` do módulo calendario-editorial (RASCUNHO|APROVADO|PUBLICADO). */
export type ContentPostStatus = "RASCUNHO" | "APROVADO" | "PUBLICADO";

/**
 * Sincronização é só de ida, uma vez: gravado no momento da confirmação do
 * plano. Depois disso `ContentPost.status` é o campo vivo (editado pela tela
 * normal do calendário) e nada escreve de volta pro item do plano —
 * sincronizar de volta exigiria mexer no loop de publicação N8N
 * (externalId/publishedAt/publishError), que fica intocado.
 */
const STATUS_MAP: Record<EditorialPlanItemStatus, ContentPostStatus> = {
  PENDENTE_CONTEUDO: "RASCUNHO",
  RASCUNHO: "RASCUNHO",
  EM_PRODUCAO: "RASCUNHO",
  AGUARDANDO_APROVACAO: "RASCUNHO",
  APROVADO: "APROVADO",
  AGENDADO: "APROVADO",
  PUBLICADO: "PUBLICADO",
};

export function mapPlanItemStatusToContentPostStatus(
  status: EditorialPlanItemStatus,
): ContentPostStatus {
  return STATUS_MAP[status];
}

/** Próxima versão ao criar uma "nova versão" do plano (1 quando não havia nenhuma anterior). */
export function computeNextPlanVersion(
  currentVersion: number | undefined | null,
): number {
  if (!currentVersion || currentVersion < 1) return 1;
  return currentVersion + 1;
}
