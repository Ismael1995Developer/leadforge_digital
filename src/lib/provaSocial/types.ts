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
  notifyEmailOnContact: boolean;
}
