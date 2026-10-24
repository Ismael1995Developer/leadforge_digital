/**
 * CODE_RENDERER dos eventos de projeto (Etapa 13B) — avisos internos à equipe.
 * Sem PII de cliente; só nome do projeto e metadados operacionais.
 */

import type { ProjectPlanStageCode } from "@prisma/client";
import {
  emailButton,
  emailInfoRow,
  emailShell,
  NAVY,
} from "@backend/lib/email/layout/shell";
import { escapeHtml } from "@backend/lib/shared/html";

export type ProjectEmailBaseParams = {
  brandName: string;
  projectName: string;
  panelUrl?: string | null;
};

const STAGE_NOTIFY_CODES = new Set<ProjectPlanStageCode>([
  "QA",
  "BETA",
  "WARRANTY",
]);

const STAGE_LABEL: Record<"QA" | "BETA" | "WARRANTY", string> = {
  QA: "QA",
  BETA: "Beta",
  WARRANTY: "Garantia",
};

function infoTable(rows: string): string {
  return `<table style="width:100%;border-collapse:collapse;font-size:14px;background:#fafafa;border-radius:8px;margin:16px 0;">${rows}</table>`;
}

function panelBlock(panelUrl: string | null | undefined): string {
  const url = panelUrl?.trim();
  if (!url) return "";
  return `
    ${emailButton(url, "Abrir no painel")}
    <p style="font-size:12px;color:#888;line-height:1.6;">
      Se o botão não funcionar, copie e cole este link no navegador:<br/>
      <a href="${url}" style="color:${NAVY};word-break:break-all;">${escapeHtml(url)}</a>
    </p>`;
}

function wrap(title: string, inner: string): string {
  return emailShell("", title, inner);
}

export function projectReviewRequestedSubject(params: {
  projectName: string;
}): string {
  return `Projeto pronto para revisão — ${params.projectName}`;
}

export function projectReviewRequestedEmail(params: ProjectEmailBaseParams): {
  subject: string;
  html: string;
} {
  const project = escapeHtml(params.projectName.trim());
  const brand = escapeHtml(params.brandName.trim());
  const inner = `
    <p style="font-size:15px;">Olá, equipe!</p>
    <p style="font-size:14px;line-height:1.6;">
      Todas as tarefas ativas do projeto <strong>${project}</strong> foram concluídas.
      O planejamento entrou em <strong>revisão</strong> e aguarda validação no painel.
    </p>
    ${infoTable(emailInfoRow("Projeto", project) + emailInfoRow("Espaço", brand))}
    ${panelBlock(params.panelUrl)}
    <p style="font-size:14px;line-height:1.6;">
      Abra o projeto no painel para aprovar ou solicitar ajustes.
    </p>`;
  return {
    subject: projectReviewRequestedSubject(params),
    html: wrap("Projeto pronto para revisão", inner),
  };
}

export function projectApprovedSubject(params: {
  projectName: string;
}): string {
  return `Projeto aprovado — ${params.projectName}`;
}

export function projectApprovedEmail(params: ProjectEmailBaseParams): {
  subject: string;
  html: string;
} {
  const project = escapeHtml(params.projectName.trim());
  const brand = escapeHtml(params.brandName.trim());
  const inner = `
    <p style="font-size:15px;">Olá, equipe!</p>
    <p style="font-size:14px;line-height:1.6;">
      O planejamento do projeto <strong>${project}</strong> foi <strong>aprovado</strong>.
      As próximas etapas operacionais podem seguir conforme o fluxo do projeto.
    </p>
    ${infoTable(emailInfoRow("Projeto", project) + emailInfoRow("Espaço", brand))}
    ${panelBlock(params.panelUrl)}`;
  return {
    subject: projectApprovedSubject(params),
    html: wrap("Projeto aprovado", inner),
  };
}

export function projectStageCompletedSubject(params: {
  projectName: string;
  stageCode: ProjectPlanStageCode;
}): string {
  const label =
    STAGE_NOTIFY_CODES.has(params.stageCode) && params.stageCode in STAGE_LABEL
      ? STAGE_LABEL[params.stageCode as keyof typeof STAGE_LABEL]
      : params.stageCode;
  return `Etapa ${label} concluída — ${params.projectName}`;
}

export function projectStageCompletedEmail(
  params: ProjectEmailBaseParams & {
    stageCode: ProjectPlanStageCode;
  },
): { subject: string; html: string } {
  if (!STAGE_NOTIFY_CODES.has(params.stageCode)) {
    throw new Error(
      "project.stage_completed só notifica QA, BETA ou WARRANTY.",
    );
  }
  const stageLabel = STAGE_LABEL[params.stageCode as keyof typeof STAGE_LABEL];
  const project = escapeHtml(params.projectName.trim());
  const brand = escapeHtml(params.brandName.trim());
  const inner = `
    <p style="font-size:15px;">Olá, equipe!</p>
    <p style="font-size:14px;line-height:1.6;">
      A etapa <strong>${escapeHtml(stageLabel)}</strong> do projeto
      <strong>${project}</strong> foi marcada como concluída.
    </p>
    ${infoTable(
      emailInfoRow("Projeto", project) +
        emailInfoRow("Etapa", escapeHtml(stageLabel)) +
        emailInfoRow("Espaço", brand),
    )}
    ${panelBlock(params.panelUrl)}`;
  return {
    subject: projectStageCompletedSubject(params),
    html: wrap(`Etapa ${stageLabel} concluída`, inner),
  };
}

export function isProjectStageNotifyCode(
  code: ProjectPlanStageCode,
): code is "QA" | "BETA" | "WARRANTY" {
  return STAGE_NOTIFY_CODES.has(code);
}
