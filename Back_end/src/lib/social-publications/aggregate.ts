/**
 * Estado agregado de publicação de um post, calculado em runtime a partir dos
 * jobs por canal — NUNCA persistido (mesmo princípio de
 * lib/integracoes/ingest.ts: "KPIs não são armazenados"). Função pura.
 */

export type SocialPublicationJobStatusValue =
  | "AGENDADO"
  | "PROCESSANDO"
  | "PUBLICADO"
  | "FALHA";

export type AggregatePublicationStatus =
  | "SEM_CANAIS"
  | "AGENDADO"
  | "PROCESSANDO"
  | "PARCIAL"
  | "PUBLICADO"
  | "FALHA";

export function computeAggregateStatus(
  jobs: { status: SocialPublicationJobStatusValue }[],
): AggregatePublicationStatus {
  if (jobs.length === 0) return "SEM_CANAIS";

  const published = jobs.filter((j) => j.status === "PUBLICADO").length;
  if (published === jobs.length) return "PUBLICADO";
  if (published > 0) return "PARCIAL";

  if (jobs.every((j) => j.status === "FALHA")) return "FALHA";
  if (jobs.some((j) => j.status === "PROCESSANDO")) return "PROCESSANDO";
  // Mistura de AGENDADO com algum FALHA isolado (sem nenhum PUBLICADO ainda):
  // o agregado reflete que ainda há trabalho pendente — o erro do canal
  // específico continua visível na lista de jobs por canal da UI.
  return "AGENDADO";
}
