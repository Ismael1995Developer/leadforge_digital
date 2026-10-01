/**
 * CODE_RENDERER — project.created e project.planning_approval_requested.
 */

import {
  emailButton,
  emailInfoRow,
  emailShell,
  NAVY,
} from "@/lib/email/layout/shell";
import { escapeHtml } from "@/lib/shared/html";
import {
  buildPlanningEstimate,
  planningEstimateRows,
  PLANNING_ESTIMATE_NOTICE,
  type PlanningEstimate,
} from "./planning-finance";

function wrap(title: string, inner: string): string {
  return emailShell("", title, inner);
}

function infoTable(rows: string): string {
  return `<table style="width:100%;border-collapse:collapse;font-size:14px;background:#fafafa;border-radius:8px;margin:16px 0;">${rows}</table>`;
}

export function projectCreatedSubject(params: { projectName: string }): string {
  return `Projeto iniciado — ${params.projectName}`;
}

export function projectCreatedEmail(params: {
  brandName: string;
  projectName: string;
  objective?: string | null;
  panelUrl?: string | null;
}): { subject: string; html: string } {
  const project = escapeHtml(params.projectName.trim());
  const brand = escapeHtml(params.brandName.trim());
  const objective = params.objective?.trim()
    ? escapeHtml(params.objective.trim())
    : null;
  const url = params.panelUrl?.trim();
  const inner = `
    <p style="font-size:15px;">Olá!</p>
    <p style="font-size:14px;line-height:1.6;">
      Registramos o projeto <strong>${project}</strong> na
      <strong>${brand}</strong>. Ele está em
      <strong>levantamento (Backlog)</strong> — ainda sem planejamento técnico
      detalhado.
    </p>
    ${infoTable(
      emailInfoRow("Projeto", project) +
        (objective ? emailInfoRow("Objetivo", objective) : "") +
        emailInfoRow("Etapa", "Backlog — definição do problema"),
    )}
    <p style="font-size:14px;line-height:1.6;">
      Próximos passos: vamos concluir a definição e, em seguida, montar o
      planejamento técnico para a sua aprovação antes do desenvolvimento.
    </p>
    ${url ? emailButton(url, "Acompanhar (quando disponível)") : ""}`;
  return {
    subject: projectCreatedSubject({ projectName: params.projectName }),
    html: wrap("Projeto criado", inner),
  };
}

export function projectPlanningApprovalSubject(params: {
  projectName: string;
}): string {
  return `Aprovação do planejamento — ${params.projectName}`;
}

export function projectPlanningApprovalEmail(params: {
  brandName: string;
  projectName: string;
  approvalUrl: string;
  objective?: string | null;
  /** Estimativa congelada no snapshot da aprovação — nunca recalculada aqui. */
  estimate: PlanningEstimate;
}): { subject: string; html: string } {
  const project = escapeHtml(params.projectName.trim());
  const brand = escapeHtml(params.brandName.trim());
  const url = params.approvalUrl.trim();
  const objective = params.objective?.trim()
    ? escapeHtml(params.objective.trim())
    : "—";
  const estimateRows = planningEstimateRows(params.estimate)
    .map((r) =>
      emailInfoRow(
        r.label,
        r.total
          ? `<strong>${escapeHtml(r.value)}</strong>`
          : escapeHtml(r.value),
      ),
    )
    .join("");
  const inner = `
    <p style="font-size:15px;">Olá!</p>
    <p style="font-size:14px;line-height:1.6;">
      O planejamento técnico do projeto <strong>${project}</strong>
      (${brand}) está pronto para a sua análise.
    </p>
    ${infoTable(
      emailInfoRow("Projeto", project) + emailInfoRow("Objetivo", objective),
    )}
    <p style="font-size:13px;font-weight:bold;margin:16px 0 0;">Resumo financeiro estimado</p>
    ${infoTable(estimateRows)}
    <p style="font-size:12px;color:#888;line-height:1.6;">
      ${escapeHtml(PLANNING_ESTIMATE_NOTICE)} Dias de Beta e de garantia não
      contam como horas.
    </p>
    <p style="font-size:14px;line-height:1.6;">
      Você pode <strong>aprovar</strong> o planejamento ou
      <strong>solicitar ajustes</strong> (com comentário).
    </p>
    ${emailButton(url, "Revisar e responder")}
    <p style="font-size:12px;color:#888;line-height:1.6;">
      Se o botão não funcionar, copie e cole este link:<br/>
      <a href="${escapeHtml(url)}" style="color:${NAVY};word-break:break-all;">${escapeHtml(url)}</a>
    </p>
    <p style="font-size:12px;color:#888;">
      Este link é pessoal e de uso único. Não encaminhe.
    </p>`;
  return {
    subject: projectPlanningApprovalSubject({
      projectName: params.projectName,
    }),
    html: wrap("Aprovação do planejamento", inner),
  };
}

export function buildProjectCreatedPreview(brandName?: string) {
  return projectCreatedEmail({
    brandName: brandName?.trim() || "LeadForge Digital",
    projectName: "Integração de estoque (demo)",
    objective: "Automatizar a sincronização entre ERP e e-commerce.",
  });
}

export function buildProjectPlanningApprovalPreview(brandName?: string) {
  return projectPlanningApprovalEmail({
    brandName: brandName?.trim() || "LeadForge Digital",
    projectName: "Integração de estoque (demo)",
    approvalUrl: "https://example.test/aprovar-planejamento/preview-token",
    objective: "Automatizar a sincronização entre ERP e e-commerce.",
    estimate: buildPlanningEstimate({
      plannedMinutes: 24 * 60,
      projectRate: { cents: 3000, source: "PROJECT_DEFAULT" },
      betaActive: true,
      betaDays: 10,
      betaMonitoringFeeCents: 10000,
      warrantyDays: 30,
      extendedWarrantyFeeCents: null,
    }),
  });
}
