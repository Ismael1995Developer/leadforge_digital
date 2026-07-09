/**
 * Tipos do Calendário Editorial (aba "Calendário" do detalhe do Cliente,
 * espaço marketing). Seguro para client e server.
 */

export type ContentItemType = "POST" | "REUNIAO";
export type ContentPostStatus = "RASCUNHO" | "APROVADO" | "PUBLICADO";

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
  createdAt: string;
  updatedAt: string;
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
