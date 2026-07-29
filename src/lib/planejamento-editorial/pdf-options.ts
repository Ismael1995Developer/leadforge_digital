/**
 * Opções de seção do material exportado pro cliente (Etapa "Gerar material
 * para o cliente"). Arquivo próprio — `documentos/format-options.ts` já
 * existente só cobre tipografia, não inclusão/exclusão de seção.
 */

export interface EditorialPdfOptions {
  includeCover: boolean;
  includeClientLogo: boolean;
  includeLeadforgeLogo: boolean;
  includeStrategicSummary: boolean;
  includeMonthlyCalendar: boolean;
  includeContentDescriptions: boolean;
  includeReelScripts: boolean;
  includeStorySequences: boolean;
  includeSeasonalDates: boolean;
  includeApprovalArea: boolean;
  detailLevel: "resumido" | "detalhado";
}

export const DEFAULT_PDF_OPTIONS: EditorialPdfOptions = {
  includeCover: true,
  includeClientLogo: true,
  includeLeadforgeLogo: true,
  includeStrategicSummary: true,
  includeMonthlyCalendar: true,
  includeContentDescriptions: true,
  includeReelScripts: true,
  includeStorySequences: true,
  includeSeasonalDates: true,
  includeApprovalArea: true,
  detailLevel: "detalhado",
};

export const PDF_OPTION_LABELS: {
  key: keyof EditorialPdfOptions;
  label: string;
}[] = [
  { key: "includeCover", label: "Capa" },
  { key: "includeClientLogo", label: "Logo do cliente" },
  { key: "includeLeadforgeLogo", label: "Logo da LeadForge" },
  { key: "includeStrategicSummary", label: "Resumo estratégico" },
  { key: "includeMonthlyCalendar", label: "Calendário mensal" },
  { key: "includeContentDescriptions", label: "Descrição dos conteúdos" },
  { key: "includeReelScripts", label: "Roteiros de Reels" },
  { key: "includeStorySequences", label: "Sequências de Stories" },
  { key: "includeSeasonalDates", label: "Datas sazonais" },
  { key: "includeApprovalArea", label: "Área para aprovação" },
];
