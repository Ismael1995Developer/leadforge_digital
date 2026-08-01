/**
 * Pré-condições do botão "Publicar agora" (e do claim em geral) — checadas
 * antes de disparar o n8n. Função pura: o repositório resolve os valores
 * frescos (post, integração, mídia, job) e só então chama isto.
 */

import type { SocialPublicationJobStatusValue } from "./aggregate";

export interface PublishPreconditionsInput {
  postStatus: "RASCUNHO" | "APROVADO" | "PUBLICADO";
  integrationStatus: "PENDING" | "CONNECTED" | "ERROR" | "DISABLED" | null;
  /** ID da Página/conta profissional configurado na ClientIntegration. */
  hasIntegrationExternalId: boolean;
  hasHttpsMedia: boolean;
  jobStatus: SocialPublicationJobStatusValue;
}

export interface PublishPreconditionsResult {
  ok: boolean;
  reason?: string;
}

export function validatePublishPreconditions(
  input: PublishPreconditionsInput,
): PublishPreconditionsResult {
  if (input.postStatus !== "APROVADO") {
    return { ok: false, reason: "O conteúdo precisa estar aprovado." };
  }
  if (input.integrationStatus !== "CONNECTED") {
    return { ok: false, reason: "A integração com esta rede não está ativa." };
  }
  if (!input.hasIntegrationExternalId) {
    return {
      ok: false,
      reason: "ID da Página/conta profissional não configurado.",
    };
  }
  if (!input.hasHttpsMedia) {
    return {
      ok: false,
      reason: "A mídia precisa ter uma URL HTTPS pública.",
    };
  }
  // Só um job AGENDADO pode ser publicado agora — PROCESSANDO já está em
  // voo, PUBLICADO/FALHA exigem retry explícito (não "publicar agora" de novo).
  if (input.jobStatus !== "AGENDADO") {
    return {
      ok: false,
      reason:
        input.jobStatus === "PUBLICADO"
          ? "Este canal já foi publicado."
          : "Este job não está pronto para publicação agora.",
    };
  }
  return { ok: true };
}
