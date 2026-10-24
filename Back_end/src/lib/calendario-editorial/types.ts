/**
 * Tipos do Calendário Editorial (aba "Calendário" do detalhe do Cliente,
 * espaço marketing). Seguro para client e server.
 */

export type ContentItemType = "POST" | "REUNIAO";
export type ContentPostStatus = "RASCUNHO" | "APROVADO" | "PUBLICADO";

/** Mídia do post (imagem, carrossel ou vídeo) — `position` 0 é a capa. */
export interface ContentPostMediaDTO {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  position: number;
  kind: "image" | "video";
}

/** Canais da publicação social multi-canal (lib/social-publications) — independente do `network` legado abaixo. */
export type SocialPublicationChannelValue = "FACEBOOK" | "INSTAGRAM";
export type SocialPublicationJobStatusValue =
  | "AGENDADO"
  | "PROCESSANDO"
  | "PUBLICADO"
  | "FALHA";
export type AggregatePublicationStatusValue =
  | "SEM_CANAIS"
  | "AGENDADO"
  | "PROCESSANDO"
  | "PARCIAL"
  | "PUBLICADO"
  | "FALHA";

export interface ContentPostDTO {
  id: string;
  clientId: string;
  /** yyyy-mm-dd (sem hora/timezone — dia civil). */
  date: string;
  type: ContentItemType;
  network: string | null;
  description: string | null;
  funnel: string | null;
  postType: string | null;
  status: ContentPostStatus;
  /** Publicação automática (preenchidos pelo N8N via webhook post.published). */
  externalId: string | null;
  publishedAt: string | null;
  publishError: string | null;
  /** Canais Meta marcados pro pipeline novo (lib/social-publications) — [] = não usa esse pipeline. */
  channels: SocialPublicationChannelValue[];
  /** Instante (ISO) em que os jobs de canal ficam elegíveis pro claim-due. */
  scheduledAt: string | null;
  /** Status agregado calculado a partir dos SocialPublicationJob do post — null quando `channels` está vazio. */
  socialChannelsStatus: AggregatePublicationStatusValue | null;
  createdAt: string;
  updatedAt: string;
  /** Ordenada por `position` — a primeira é a capa/miniatura. */
  media: ContentPostMediaDTO[];
}

/** Redes/canais de postagem — inclui WhatsApp e e-mail marketing (não são "redes sociais" de verdade, mas entram no mesmo seletor). */
export const NETWORKS: { value: string; label: string }[] = [
  { value: "INSTAGRAM", label: "Instagram" },
  { value: "FACEBOOK", label: "Facebook" },
  { value: "WHATSAPP", label: "WhatsApp" },
  { value: "EMAIL", label: "E-mail Marketing" },
  { value: "LINKEDIN", label: "LinkedIn" },
  { value: "TIKTOK", label: "TikTok" },
  { value: "OUTRO", label: "Outro" },
];

export const NETWORK_LABELS: Record<string, string> = Object.fromEntries(
  NETWORKS.map((n) => [n.value, n.label]),
);

/** Tipo de peça — texto livre no formulário, lista só de sugestão. */
export const POST_TYPES: string[] = [
  "Feed",
  "Reels",
  "Stories",
  "Carrossel",
  "Vídeo",
  "Artigo/Blog",
  "E-mail",
  "Outro",
];

export const STATUS_OPTIONS: { value: ContentPostStatus; label: string }[] = [
  { value: "RASCUNHO", label: "Rascunho" },
  { value: "APROVADO", label: "Aprovado" },
  { value: "PUBLICADO", label: "Publicado" },
];

export const STATUS_LABELS: Record<ContentPostStatus, string> =
  Object.fromEntries(STATUS_OPTIONS.map((s) => [s.value, s.label])) as Record<
    ContentPostStatus,
    string
  >;
