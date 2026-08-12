/**
 * Config pública do site em geral — uma única linha por tenant, editável em
 * Comercial > Website (admin). Nome do módulo é histórico (começou só com
 * os indicadores numéricos da prova social); hoje também guarda o vídeo de
 * demonstração da LP WhatsApp IA e o toggle de notificação por e-mail dos
 * formulários de contato.
 */

import { prisma } from "@/lib/prisma";
import type { ProvaSocialStatsDTO } from "./types";
import type { UpdateProvaSocialStatsInput } from "./validation";

const TENANT_ID = "leadforge";

const EMPTY: ProvaSocialStatsDTO = {
  negociosAtendidos: "",
  leadsProcessados: "",
  tempoRespostaMedio: "",
  videoDemoUrl: "",
  videoDemoTitle: "",
  videoFunilUrl: "",
  videoTarefasUrl: "",
  notifyEmailOnContact: true,
};

/**
 * Placeholders exibidos na LP pública enquanto o campo correspondente não
 * for preenchido no painel — nunca inventar um número aqui.
 */
const PLACEHOLDERS: Pick<
  ProvaSocialStatsDTO,
  "negociosAtendidos" | "leadsProcessados" | "tempoRespostaMedio"
> = {
  negociosAtendidos: "{{PREENCHER: número de negócios atendidos}}",
  leadsProcessados: "{{PREENCHER: leads processados pela IA}}",
  tempoRespostaMedio: "{{PREENCHER: tempo médio de resposta da IA}}",
};

function toDTO(row: {
  negociosAtendidos: string;
  leadsProcessados: string;
  tempoRespostaMedio: string;
  videoDemoUrl: string;
  videoDemoTitle: string;
  videoFunilUrl: string;
  videoTarefasUrl: string;
  notifyEmailOnContact: boolean;
}): ProvaSocialStatsDTO {
  return {
    negociosAtendidos: row.negociosAtendidos,
    leadsProcessados: row.leadsProcessados,
    tempoRespostaMedio: row.tempoRespostaMedio,
    videoDemoUrl: row.videoDemoUrl,
    videoDemoTitle: row.videoDemoTitle,
    videoFunilUrl: row.videoFunilUrl,
    videoTarefasUrl: row.videoTarefasUrl,
    notifyEmailOnContact: row.notifyEmailOnContact,
  };
}

/** Valores crus (podem vir vazios) — usado pelo formulário no painel. */
export async function getProvaSocialStats(): Promise<ProvaSocialStatsDTO> {
  const row = await prisma.provaSocialStats.findUnique({
    where: { tenantId: TENANT_ID },
  });
  if (!row) return EMPTY;
  return toDTO(row);
}

export async function updateProvaSocialStats(
  input: UpdateProvaSocialStatsInput,
): Promise<ProvaSocialStatsDTO> {
  const row = await prisma.provaSocialStats.upsert({
    where: { tenantId: TENANT_ID },
    create: { tenantId: TENANT_ID, ...input },
    update: input,
  });
  return toDTO(row);
}

/**
 * Valores para exibição pública — campo vazio cai no placeholder
 * {{PREENCHER: ...}} correspondente em vez de mostrar um número em branco.
 */
export async function getProvaSocialStatsForDisplay(): Promise<ProvaSocialStatsDTO> {
  const stats = await getProvaSocialStats();
  return {
    ...stats,
    negociosAtendidos:
      stats.negociosAtendidos || PLACEHOLDERS.negociosAtendidos,
    leadsProcessados: stats.leadsProcessados || PLACEHOLDERS.leadsProcessados,
    tempoRespostaMedio:
      stats.tempoRespostaMedio || PLACEHOLDERS.tempoRespostaMedio,
  };
}

/** Vídeo "Ver demonstração" da LP WhatsApp IA — vazio = <VideoDemo> mostra
 *  o placeholder "ainda não publicado" em vez de tentar embutir URL inválida. */
export async function getVideoDemoConfig(): Promise<{
  videoDemoUrl: string;
  videoDemoTitle: string;
}> {
  const stats = await getProvaSocialStats();
  return {
    videoDemoUrl: stats.videoDemoUrl,
    videoDemoTitle: stats.videoDemoTitle,
  };
}

/** URLs dos vídeos da seção "Plataforma em ação" (funil de vendas, tarefas)
 *  — vazio = <InlineVideoCard> usa a gravação local empacotada no repo. */
export async function getPlatformVideosConfig(): Promise<{
  videoFunilUrl: string;
  videoTarefasUrl: string;
}> {
  const stats = await getProvaSocialStats();
  return {
    videoFunilUrl: stats.videoFunilUrl,
    videoTarefasUrl: stats.videoTarefasUrl,
  };
}

/** Se o e-mail de aviso ao admin deve ser enviado quando um formulário de
 *  contato público é recebido (Configurações > Notificações do site). A
 *  criação do card no CRM nunca depende deste valor. */
export async function getNotifyEmailOnContact(): Promise<boolean> {
  const stats = await getProvaSocialStats();
  return stats.notifyEmailOnContact;
}
