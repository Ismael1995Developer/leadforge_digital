/**
 * Rótulos do status de etapa do projeto — puro, sem dependência de interface.
 *
 * Moravam em `panel/planejamentos/labels.ts`, e o documento do projeto
 * (`project-documentation.ts`, backend) importava de um módulo do painel só
 * para escrever "Em andamento". O painel reexporta daqui.
 */

import type { ProjectPlanStageStatus } from "@prisma/client";

export const STAGE_STATUS_LABELS: Record<ProjectPlanStageStatus, string> = {
  PENDING: "Pendente",
  IN_PROGRESS: "Em andamento",
  DONE: "Concluída",
  SKIPPED: "Dispensada",
};
