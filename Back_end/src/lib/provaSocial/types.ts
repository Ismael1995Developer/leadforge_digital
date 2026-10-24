/**
 * Config pública do site em geral (Comercial > Website) — uma única linha
 * por tenant. Nome "ProvaSocial" é histórico (começou só com os indicadores
 * numéricos de <ProvaSocial />); hoje também guarda o vídeo de demonstração
 * da LP WhatsApp IA e o toggle de notificação por e-mail dos formulários.
 */

export interface ProvaSocialStatsDTO {
  negociosAtendidos: string;
  leadsProcessados: string;
  tempoRespostaMedio: string;
  videoDemoUrl: string;
  videoDemoTitle: string;
  videoFunilUrl: string;
  videoTarefasUrl: string;
  /** true quando o painel tem um arquivo enviado pra este vídeo (tem
   *  prioridade sobre o campo de URL correspondente enquanto existir). */
  videoDemoUploaded: boolean;
  videoFunilUploaded: boolean;
  videoTarefasUploaded: boolean;
  notifyEmailOnContact: boolean;
}

/** Os 3 vídeos configuráveis em Comercial > Website — usado pelas rotas de
 *  upload/remoção (`/api/painel/website/videos/[slot]`) e de servir
 *  publicamente (`/api/public/website-videos/[slot]`). */
export const VIDEO_UPLOAD_SLOTS = ["demo", "funil", "tarefas"] as const;
export type VideoUploadSlot = (typeof VIDEO_UPLOAD_SLOTS)[number];
