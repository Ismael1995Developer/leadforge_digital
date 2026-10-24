/**
 * Config pública do site em geral — uma única linha por tenant, editável em
 * Comercial > Website (admin). Nome do módulo é histórico (começou só com
 * os indicadores numéricos da prova social); hoje também guarda o vídeo de
 * demonstração da LP WhatsApp IA e o toggle de notificação por e-mail dos
 * formulários de contato.
 */

import { prisma } from "@backend/lib/prisma";
import { BadRequestError } from "@backend/lib/api";
import { saveUpload, deleteUpload } from "@backend/lib/uploads/storage";
import type { ProvaSocialStatsDTO, VideoUploadSlot } from "./types";
import type { UpdateProvaSocialStatsInput } from "./validation";

const TENANT_ID = "leadforge";

const VIDEO_MAX_BYTES = 25 * 1024 * 1024;
const VIDEO_MIME_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

/** Nome da coluna de caminho enviado, por slot — só usado dentro deste módulo. */
const UPLOAD_PATH_FIELD = {
  demo: "videoDemoUploadPath",
  funil: "videoFunilUploadPath",
  tarefas: "videoTarefasUploadPath",
} as const satisfies Record<VideoUploadSlot, string>;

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

type StatsRow = {
  negociosAtendidos: string;
  leadsProcessados: string;
  tempoRespostaMedio: string;
  videoDemoUrl: string;
  videoDemoTitle: string;
  videoFunilUrl: string;
  videoTarefasUrl: string;
  videoDemoUploadPath: string | null;
  videoFunilUploadPath: string | null;
  videoTarefasUploadPath: string | null;
  notifyEmailOnContact: boolean;
};

function toDTO(row: StatsRow): ProvaSocialStatsDTO {
  return {
    negociosAtendidos: row.negociosAtendidos,
    leadsProcessados: row.leadsProcessados,
    tempoRespostaMedio: row.tempoRespostaMedio,
    videoDemoUrl: row.videoDemoUrl,
    videoDemoTitle: row.videoDemoTitle,
    videoFunilUrl: row.videoFunilUrl,
    videoTarefasUrl: row.videoTarefasUrl,
    videoDemoUploaded: Boolean(row.videoDemoUploadPath),
    videoFunilUploaded: Boolean(row.videoFunilUploadPath),
    videoTarefasUploaded: Boolean(row.videoTarefasUploadPath),
    notifyEmailOnContact: row.notifyEmailOnContact,
  };
}

const EMPTY_ROW: StatsRow = {
  negociosAtendidos: "",
  leadsProcessados: "",
  tempoRespostaMedio: "",
  videoDemoUrl: "",
  videoDemoTitle: "",
  videoFunilUrl: "",
  videoTarefasUrl: "",
  videoDemoUploadPath: null,
  videoFunilUploadPath: null,
  videoTarefasUploadPath: null,
  notifyEmailOnContact: true,
};

/** Linha crua (inclui os caminhos de upload, uso interno deste módulo). */
async function getRow(): Promise<StatsRow> {
  const row = await prisma.provaSocialStats.findUnique({
    where: { tenantId: TENANT_ID },
  });
  return row ?? EMPTY_ROW;
}

/** Valores crus (podem vir vazios) — usado pelo formulário no painel. */
export async function getProvaSocialStats(): Promise<ProvaSocialStatsDTO> {
  return toDTO(await getRow());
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

/** URL pública que serve o arquivo enviado pro painel para este slot. */
function uploadServingUrl(slot: VideoUploadSlot): string {
  return `/api/public/website-videos/${slot}`;
}

/** Efetiva: o arquivo enviado (se houver) tem prioridade sobre a URL colada
 *  — mesmo padrão de "upload substitui URL" do resto do painel (ex.: logo
 *  de cliente). Vazios os dois lados, cai numa string vazia (o componente
 *  de exibição decide o fallback: gravação local ou placeholder). */
function effectiveVideoUrl(
  row: StatsRow,
  slot: VideoUploadSlot,
  urlField: "videoDemoUrl" | "videoFunilUrl" | "videoTarefasUrl",
): string {
  if (row[UPLOAD_PATH_FIELD[slot]]) return uploadServingUrl(slot);
  return row[urlField];
}

/** Vídeo "Ver demonstração" da LP WhatsApp IA — vazio (sem upload nem URL)
 *  = <VideoDemo> usa a gravação local empacotada no repo. */
export async function getVideoDemoConfig(): Promise<{
  videoDemoUrl: string;
  videoDemoTitle: string;
}> {
  const row = await getRow();
  return {
    videoDemoUrl: effectiveVideoUrl(row, "demo", "videoDemoUrl"),
    videoDemoTitle: row.videoDemoTitle,
  };
}

/** URLs dos vídeos da seção "Plataforma em ação" (funil de vendas, tarefas)
 *  — vazio = <InlineVideoCard> usa a gravação local empacotada no repo. */
export async function getPlatformVideosConfig(): Promise<{
  videoFunilUrl: string;
  videoTarefasUrl: string;
}> {
  const row = await getRow();
  return {
    videoFunilUrl: effectiveVideoUrl(row, "funil", "videoFunilUrl"),
    videoTarefasUrl: effectiveVideoUrl(row, "tarefas", "videoTarefasUrl"),
  };
}

/** Se o e-mail de aviso ao admin deve ser enviado quando um formulário de
 *  contato público é recebido (Configurações > Notificações do site). A
 *  criação do card no CRM nunca depende deste valor. */
export async function getNotifyEmailOnContact(): Promise<boolean> {
  const stats = await getProvaSocialStats();
  return stats.notifyEmailOnContact;
}

/** Caminho de armazenamento do vídeo enviado pro slot (para servir
 *  publicamente) — null se este slot não tem upload (usa a URL colada). */
export async function getVideoUploadPath(
  slot: VideoUploadSlot,
): Promise<string | null> {
  const row = await getRow();
  return row[UPLOAD_PATH_FIELD[slot]];
}

/** Envia (substituindo o anterior) o arquivo de vídeo de um slot — passa a
 *  ter prioridade sobre a URL colada nesse mesmo slot enquanto existir. */
export async function setVideoUpload(
  slot: VideoUploadSlot,
  file: File,
): Promise<ProvaSocialStatsDTO> {
  if (!VIDEO_MIME_TYPES.has(file.type)) {
    throw new BadRequestError("Envie um vídeo MP4, WebM ou MOV.");
  }
  if (file.size > VIDEO_MAX_BYTES) {
    throw new BadRequestError(
      `Vídeo muito grande (máx. ${VIDEO_MAX_BYTES / (1024 * 1024)}MB).`,
    );
  }

  const existing = await getRow();
  const saved = await saveUpload(file, "site/videos");
  const previousPath = existing[UPLOAD_PATH_FIELD[slot]];
  if (previousPath) await deleteUpload(previousPath);

  const row = await prisma.provaSocialStats.upsert({
    where: { tenantId: TENANT_ID },
    create: { tenantId: TENANT_ID, [UPLOAD_PATH_FIELD[slot]]: saved.filePath },
    update: { [UPLOAD_PATH_FIELD[slot]]: saved.filePath },
  });
  return toDTO(row);
}

/** Remove o arquivo enviado do slot — volta a valer a URL colada (ou o
 *  fallback local) até um novo upload. */
export async function removeVideoUpload(
  slot: VideoUploadSlot,
): Promise<ProvaSocialStatsDTO> {
  const existing = await getRow();
  const previousPath = existing[UPLOAD_PATH_FIELD[slot]];
  if (previousPath) await deleteUpload(previousPath);

  const row = await prisma.provaSocialStats.upsert({
    where: { tenantId: TENANT_ID },
    create: { tenantId: TENANT_ID },
    update: { [UPLOAD_PATH_FIELD[slot]]: null },
  });
  return toDTO(row);
}
