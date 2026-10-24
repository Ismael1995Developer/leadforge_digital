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

export type PdfOptionGroup = "capa" | "conteudo" | "encerramento";

export const PDF_OPTION_GROUP_LABELS: Record<PdfOptionGroup, string> = {
  capa: "Capa",
  conteudo: "Conteúdo",
  encerramento: "Encerramento",
};

export const PDF_OPTION_LABELS: {
  key: keyof EditorialPdfOptions;
  label: string;
  group: PdfOptionGroup;
}[] = [
  { key: "includeCover", label: "Capa", group: "capa" },
  { key: "includeClientLogo", label: "Logo do cliente", group: "capa" },
  { key: "includeLeadforgeLogo", label: "Logo da LeadForge", group: "capa" },
  {
    key: "includeStrategicSummary",
    label: "Resumo estratégico",
    group: "conteudo",
  },
  {
    key: "includeMonthlyCalendar",
    label: "Calendário mensal",
    group: "conteudo",
  },
  {
    key: "includeContentDescriptions",
    label: "Descrição dos conteúdos",
    group: "conteudo",
  },
  { key: "includeReelScripts", label: "Roteiros de Reels", group: "conteudo" },
  {
    key: "includeStorySequences",
    label: "Sequências de Stories",
    group: "conteudo",
  },
  { key: "includeSeasonalDates", label: "Datas sazonais", group: "conteudo" },
  {
    key: "includeApprovalArea",
    label: "Área para aprovação",
    group: "encerramento",
  },
];
