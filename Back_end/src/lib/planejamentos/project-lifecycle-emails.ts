/**
 * CODE_RENDERER — project.created, project.planning_approval_requested e
 * project.documentation_delivered (e-mails ao Client). Todo texto vindo de
 * pessoa passa por `escapeHtml`.
 * Layout de e-mail: tabelas e estilos inline, sem grid, script ou imagem.
 */

import type { ProjectComplexity, ProjectPlanStageCode } from "@prisma/client";
import {
  emailButton,
  emailCard,
  emailInfoRow,
  emailInfoTable,
  emailSectionTitle,
  emailShell,
  NAVY,
} from "@backend/lib/email/layout/shell";
import { escapeHtml } from "@backend/lib/shared/html";
import { PROJECT_COMPLEXITY_LABELS } from "./complexity-labels";
import {
  buildPlanningEstimate,
  planningInvestmentRows,
  PLANNING_ESTIMATE_NOTICE,
} from "./planning-finance";
import {
  buildPlanningApprovalSnapshot,
  planningApprovalDocumentFromSnapshot,
  PLANNING_APPROVAL_CTA,
  PLANNING_APPROVAL_CTA_HELPER,
  PLANNING_APPROVAL_INTRO,
  PLANNING_APPROVAL_SECTIONS as SECTIONS,
  projectStageSteps,
  STAGE_STEP_TEXT,
  textToLines,
  type PlanningApprovalDocument,
} from "./planning-approval-document";

const esc = escapeHtml;
const P = "margin:0 0 14px;font-size:14px;line-height:1.6;color:#374151;";
const MUTED = "font-size:12px;line-height:1.6;color:#6b7280;";

function brandHeader(brandName: string): string {
  return `<p style="margin:8px 0 0;font-size:13px;opacity:.9;">${esc(brandName.trim())}</p>`;
}

/** Nome do projeto em destaque + frase de contexto. */
function heading(projectName: string, subtitle: string): string {
  return `<p style="margin:0 0 4px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#6b7280;">Projeto</p>
    <p style="margin:0 0 10px;font-size:22px;line-height:1.3;font-weight:bold;color:${NAVY};">${esc(projectName.trim())}</p>
    <p style="${P}">${subtitle}</p>`;
}

/** Texto multilinha: lista quando há várias linhas, parágrafo quando uma. */
function richText(text: string): string {
  const lines = textToLines(text);
  if (lines.length <= 1) {
    return `<p style="margin:0;">${esc(lines[0] ?? text.trim())}</p>`;
  }
  return `<ul style="margin:0;padding-left:20px;">${lines
    .map((l) => `<li style="margin:0 0 4px;">${esc(l)}</li>`)
    .join("")}</ul>`;
}

function labeled(label: string, text: string | null): string {
  if (!text) return "";
  return `<p style="margin:0 0 4px;font-size:12px;font-weight:bold;color:#4b5563;">${label}</p>
    <div style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#1f2937;">${richText(text)}</div>`;
}

/** Etapas em lista vertical: legível no celular e sem depender de cor. */
function stagesBlock(current: ProjectPlanStageCode): string {
  const rows = projectStageSteps(current)
    .map(({ label, state }) => {
      const mark = state === "done" ? "✓" : state === "current" ? "●" : "○";
      const color =
        state === "next" ? "#9ca3af" : state === "current" ? "#F2531B" : NAVY;
      const text = STAGE_STEP_TEXT[state];
      return `<tr>
        <td style="width:24px;padding:4px 0;font-size:14px;color:${color};text-align:center;" aria-hidden="true">${mark}</td>
        <td style="padding:4px 8px;font-size:14px;color:${state === "next" ? "#6b7280" : "#111827"};${state === "current" ? "font-weight:bold;" : ""}">${label}${text ? ` <span style="font-size:12px;color:#6b7280;font-weight:normal;">(${text})</span>` : ""}</td>
      </tr>`;
    })
    .join("");
  return emailCard(
    `<table role="presentation" width="100%" style="border-collapse:collapse;">${rows}</table>`,
  );
}

// ---- project.created ----

export function projectCreatedSubject(params: { projectName: string }): string {
  return `Projeto iniciado — ${params.projectName}`;
}

const NEXT_STEPS = [
  "Definição do problema e do escopo",
  "Planejamento técnico",
  "Aprovação do planejamento por você",
  "Execução",
];

export function projectCreatedEmail(params: {
  brandName: string;
  projectName: string;
  clientName?: string | null;
  objective?: string | null;
  complexity?: ProjectComplexity | null;
  openedAt: Date;
  timeZone?: string;
}): { subject: string; html: string } {
  const summary = [
    params.clientName?.trim()
      ? emailInfoRow("Cliente", esc(params.clientName.trim()))
      : "",
    params.objective?.trim()
      ? emailInfoRow("Objetivo", esc(params.objective.trim()))
      : "",
    params.complexity
      ? emailInfoRow(
          "Complexidade",
          PROJECT_COMPLEXITY_LABELS[params.complexity],
        )
      : "",
    emailInfoRow(
      "Data de abertura",
      params.openedAt.toLocaleDateString("pt-BR", {
        timeZone: params.timeZone ?? "America/Sao_Paulo",
      }),
    ),
  ].join("");

  const inner = `
    ${heading(params.projectName, "Seu projeto foi registrado e entrou na etapa de levantamento.")}
    ${emailSectionTitle("Resumo")}
    ${emailInfoTable(summary)}
    ${emailSectionTitle("Etapa atual")}
    ${emailCard(`<p style="margin:0 0 2px;font-weight:bold;color:${NAVY};">Backlog</p><p style="margin:0;">Levantamento e definição do projeto</p>`)}
    ${stagesBlock("BACKLOG")}
    ${emailSectionTitle("Próximos passos")}
    <ol style="margin:0 0 16px;padding-left:22px;font-size:14px;line-height:1.7;color:#1f2937;">
      ${NEXT_STEPS.map((s) => `<li>${s}</li>`).join("")}
    </ol>
    <p style="${MUTED}">
      Você receberá o planejamento técnico por e-mail para aprovar antes do
      início do desenvolvimento.
    </p>`;

  return {
    subject: projectCreatedSubject({ projectName: params.projectName }),
    html: emailShell(brandHeader(params.brandName), "Projeto iniciado", inner),
  };
}

// ---- project.planning_approval_requested ----

export function projectPlanningApprovalSubject(params: {
  projectName: string;
}): string {
  return `Aprovação do planejamento — ${params.projectName}`;
}

function definitionBlock(d: PlanningApprovalDocument["definition"]): string {
  const scope =
    (d.scopeIn
      ? emailCard(
          `<p style="margin:0 0 6px;font-size:12px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#166534;">Escopo incluído</p>${richText(d.scopeIn)}`,
        )
      : "") +
    (d.scopeOut
      ? emailCard(
          `<p style="margin:0 0 6px;font-size:12px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#991b1b;">Fora do escopo</p>${richText(d.scopeOut)}`,
        )
      : "");
  const body =
    labeled("Problema", d.problemStatement) +
    labeled("Objetivo", d.objective) +
    labeled("Descrição", d.description) +
    scope +
    labeled("Estratégia de execução", d.executionStrategy) +
    labeled("Complexidade", d.complexity);
  return body ? emailSectionTitle(SECTIONS.definition) + body : "";
}

function scheduleBlock(rows: PlanningApprovalDocument["schedule"]): string {
  return (
    emailSectionTitle(SECTIONS.schedule) +
    emailInfoTable(
      rows.map((r) => emailInfoRow(r.label, esc(r.value))).join(""),
    )
  );
}

function investmentBlock(doc: PlanningApprovalDocument): string {
  if (!doc.estimate) return "";
  const rows = planningInvestmentRows(doc.estimate)
    .map((r) =>
      r.total
        ? `<tr><td colspan="2" style="padding:0;"><div style="border-top:2px solid #fed7c3;margin:8px 0 0;"></div></td></tr>
           <tr>
             <td style="padding:10px 0 0;font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:${NAVY};">${esc(r.label)}</td>
             <td style="padding:10px 0 0;text-align:right;font-size:22px;font-weight:bold;color:${NAVY};white-space:nowrap;">${esc(r.value)}</td>
           </tr>`
        : `<tr>
             <td style="padding:6px 0;font-size:14px;color:#374151;">${esc(r.label)}${r.detail ? `<br/><span style="font-size:12px;color:#6b7280;">${esc(r.detail)}</span>` : ""}</td>
             <td style="padding:6px 0;text-align:right;font-size:14px;font-weight:bold;color:#111827;white-space:nowrap;">${esc(r.value)}</td>
           </tr>`,
    )
    .join("");
  return (
    emailSectionTitle(SECTIONS.investment) +
    emailCard(
      `<table role="presentation" width="100%" style="border-collapse:collapse;">${rows}</table>
       <p style="margin:12px 0 0;${MUTED}">${esc(PLANNING_ESTIMATE_NOTICE)} Dias de Beta e de garantia não contam como horas.</p>`,
      "highlight",
    )
  );
}

function tasksBlock(doc: PlanningApprovalDocument): string {
  if (doc.tasks.length === 0) return "";
  const rows = doc.tasks
    .map(
      (t) => `<tr>
        <td style="padding:8px 0;border-bottom:1px solid #eef0f3;font-size:14px;color:#111827;">${esc(t.title)}${t.critical ? `<br/><span style="display:inline-block;margin-top:3px;font-size:11px;font-weight:bold;color:#9a3412;background:#ffedd5;border-radius:4px;padding:1px 6px;">Caminho crítico</span>` : ""}</td>
        <td style="padding:8px 0 8px 12px;border-bottom:1px solid #eef0f3;text-align:right;font-size:14px;color:#374151;white-space:nowrap;vertical-align:top;">${t.estimate ? esc(t.estimate) : "—"}</td>
      </tr>`,
    )
    .join("");
  const more =
    doc.hiddenTasks > 0
      ? `<p style="margin:8px 0 0;${MUTED}">+ ${doc.hiddenTasks} atividade(s) no planejamento completo.</p>`
      : "";
  return (
    emailSectionTitle(SECTIONS.tasks) +
    emailCard(
      `<table role="presentation" width="100%" style="border-collapse:collapse;">${rows}</table>${more}`,
    )
  );
}

/** Um card por risco: cinco colunas não cabem num celular. */
function risksBlock(doc: PlanningApprovalDocument): string {
  if (doc.risks.length === 0) return "";
  const cards = doc.risks
    .map((r) =>
      emailCard(
        `<p style="margin:0 0 6px;font-weight:bold;color:#111827;">${esc(r.title)}</p>
         <p style="margin:0 0 6px;font-size:13px;color:#374151;">Probabilidade: <strong>${esc(r.probability)}</strong> · Impacto: <strong>${esc(r.impact)}</strong></p>
         ${r.mitigation ? `<p style="margin:0 0 4px;font-size:13px;color:#374151;"><strong>Mitigação:</strong> ${esc(r.mitigation)}</p>` : ""}
         ${r.contingencyPlan ? `<p style="margin:0;font-size:13px;color:#374151;"><strong>Plano B:</strong> ${esc(r.contingencyPlan)}</p>` : ""}`,
      ),
    )
    .join("");
  return emailSectionTitle(SECTIONS.risks) + cards;
}

function dependenciesBlock(doc: PlanningApprovalDocument): string {
  if (doc.dependencies.length === 0) return "";
  const items = doc.dependencies
    .map(
      (d) =>
        `<li style="margin:0 0 6px;"><strong>${esc(d.name)}</strong> <span style="color:#6b7280;">— ${esc(d.type)}</span>${d.critical ? ` <span style="font-size:11px;font-weight:bold;color:#9a3412;background:#ffedd5;border-radius:4px;padding:1px 6px;">Crítica</span>` : ""}</li>`,
    )
    .join("");
  return (
    emailSectionTitle(SECTIONS.dependencies) +
    emailCard(`<ul style="margin:0;padding-left:20px;">${items}</ul>`)
  );
}

function qaBlock(doc: PlanningApprovalDocument): string {
  if (!doc.qaPlan) return "";
  return emailSectionTitle(SECTIONS.qa) + emailCard(richText(doc.qaPlan));
}

export function projectPlanningApprovalEmail(params: {
  brandName: string;
  approvalUrl: string;
  /** Documento do snapshot congelado da revisão — nunca recalculado aqui. */
  document: PlanningApprovalDocument;
}): { subject: string; html: string } {
  const doc = params.document;
  const url = params.approvalUrl.trim();
  const inner = `
    ${heading(doc.projectName, esc(PLANNING_APPROVAL_INTRO))}
    ${emailSectionTitle(SECTIONS.stages)}
    ${stagesBlock("PLANNING")}
    ${definitionBlock(doc.definition)}
    ${scheduleBlock(doc.schedule)}
    ${investmentBlock(doc)}
    ${tasksBlock(doc)}
    ${risksBlock(doc)}
    ${dependenciesBlock(doc)}
    ${qaBlock(doc)}
    <div style="margin-top:28px;">${emailButton(url, PLANNING_APPROVAL_CTA)}</div>
    <p style="margin:0 0 16px;text-align:center;font-size:14px;color:#374151;">${PLANNING_APPROVAL_CTA_HELPER}</p>
    <p style="${MUTED}">
      Se o botão não funcionar, copie e cole este link no navegador:<br/>
      <a href="${esc(url)}" style="color:${NAVY};word-break:break-all;">${esc(url)}</a>
    </p>
    <p style="${MUTED}">
      Revisão ${doc.revision}. Este link é pessoal e de uso único — não encaminhe.
    </p>`;
  return {
    subject: projectPlanningApprovalSubject({ projectName: doc.projectName }),
    html: emailShell(
      brandHeader(params.brandName),
      "Planejamento pronto para aprovação",
      inner,
      "Este é um e-mail automático. Não encaminhe: o link permite responder em seu nome.",
    ),
  };
}

// ---- project.documentation_delivered ----

export function projectDocumentationSubject(params: {
  projectName: string;
}): string {
  return `Documentação do projeto — ${params.projectName}`;
}

const DOCUMENTATION_CONTENTS = [
  "Definição do projeto: problema, objetivo e escopo",
  "Planejamento técnico, riscos e dependências",
  "Tarefas de cada etapa, com o que foi decidido e entregue",
];

/** O PDF vai anexado; o corpo só resume e diz o que tem nele. */
export function projectDocumentationEmail(params: {
  brandName: string;
  projectName: string;
  clientName?: string | null;
  betaCompletedAt: Date;
  warrantyDays: number;
  warrantyEndsAt: Date;
  fileName: string;
  timeZone?: string;
}): { subject: string; html: string } {
  const timeZone = params.timeZone ?? "America/Sao_Paulo";
  const date = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone });
  const summary = [
    params.clientName?.trim()
      ? emailInfoRow("Cliente", esc(params.clientName.trim()))
      : "",
    emailInfoRow("Beta concluído em", date(params.betaCompletedAt)),
    emailInfoRow(
      "Garantia",
      `${params.warrantyDays} dias (até ${date(params.warrantyEndsAt)})`,
    ),
    emailInfoRow("Arquivo anexo", esc(params.fileName)),
  ].join("");

  const inner = `
    ${heading(params.projectName, "Concluímos a homologação (Beta) do seu projeto. A documentação completa segue anexa a este e-mail, em PDF.")}
    ${emailSectionTitle("Resumo")}
    ${emailInfoTable(summary)}
    ${emailSectionTitle("O que está no documento")}
    <ul style="margin:0 0 16px;padding-left:22px;font-size:14px;line-height:1.7;color:#1f2937;">
      ${DOCUMENTATION_CONTENTS.map((s) => `<li>${s}</li>`).join("")}
    </ul>
    ${emailSectionTitle("Etapa atual")}
    ${stagesBlock("WARRANTY")}
    <p style="${MUTED}">
      Guarde este documento: ele registra o que foi planejado e entregue.
      Durante a garantia, fale conosco se encontrar algum problema no que foi
      entregue.
    </p>`;

  return {
    subject: projectDocumentationSubject({ projectName: params.projectName }),
    html: emailShell(
      brandHeader(params.brandName),
      "Documentação do projeto",
      inner,
    ),
  };
}

// ---- Previews (Central de e-mails) — fixture fictícia, sem PII nem token ----

export function buildProjectCreatedPreview(brandName?: string) {
  return projectCreatedEmail({
    brandName: brandName?.trim() || "LeadForge Digital",
    projectName: "Integração CRM",
    clientName: "Cliente Exemplo Ltda",
    objective: "Centralizar os leads do site e do WhatsApp no CRM.",
    complexity: "MEDIUM",
    openedAt: new Date("2026-09-25T12:00:00.000Z"),
  });
}

export const PLANNING_APPROVAL_PREVIEW_URL =
  "https://example.test/aprovar-planejamento/exemplo";

export function buildPlanningApprovalPreviewDocument(): PlanningApprovalDocument {
  const snapshot = buildPlanningApprovalSnapshot({
    plan: {
      clientId: null,
      name: "Integração CRM",
      planningRevision: 1,
      objective: "Centralizar os leads do site e do WhatsApp no CRM.",
      problemStatement:
        "Leads chegam por vários canais e se perdem antes do primeiro contato.",
      description:
        "Formulário do site e WhatsApp enviam os leads direto ao CRM, com aviso ao time comercial.",
      scopeIn:
        "- Integração do formulário do site\n- Integração do WhatsApp\n- Aviso ao time comercial",
      scopeOut: "- Aplicativo mobile\n- Migração de leads antigos",
      executionStrategy:
        "Entregas semanais, começando pelo formulário do site.",
      complexity: "MEDIUM",
      qaPlan:
        "Testes de ponta a ponta com leads fictícios em cada canal antes do Beta.",
      startDate: new Date("2026-09-25T12:00:00.000Z"),
      endDate: new Date("2026-10-02T12:00:00.000Z"),
      betaActive: true,
      betaDays: 10,
      warrantyDays: 30,
    },
    estimate: buildPlanningEstimate({
      plannedMinutes: 24 * 60,
      projectRate: { cents: 3000, source: "PROJECT_DEFAULT" },
      betaActive: true,
      betaDays: 10,
      betaMonitoringFeeCents: 10000,
      warrantyDays: 30,
      extendedWarrantyFeeCents: null,
    }),
    tasks: [
      { title: "Integração SellFlux", estimatedMinutes: 240, isCritical: true },
      { title: "Formulário do site", estimatedMinutes: 480, isCritical: false },
      { title: "Webhook do WhatsApp", estimatedMinutes: 480, isCritical: true },
      {
        title: "Aviso ao time comercial",
        estimatedMinutes: 240,
        isCritical: false,
      },
    ],
    risks: [
      {
        title: "Limite de envio da API do WhatsApp",
        probability: "MEDIUM",
        impact: "HIGH",
        mitigation: "Fila com reenvio automático.",
        contingencyPlan: "Notificação por e-mail enquanto a API normaliza.",
      },
      {
        title: "Atraso na liberação de acesso ao CRM",
        probability: "LOW_MEDIUM",
        impact: "MEDIUM",
        mitigation: "Pedido de acesso na primeira semana.",
        contingencyPlan: null,
      },
    ],
    dependencies: [
      {
        type: "ACCESS",
        name: "Acesso de administrador ao CRM",
        critical: true,
      },
      {
        type: "EXTERNAL_SERVICE",
        name: "API oficial do WhatsApp",
        critical: false,
      },
      { type: "TOOL", name: "SellFlux", critical: false },
    ],
  });
  return planningApprovalDocumentFromSnapshot(snapshot, { revision: 1 });
}

export function buildProjectPlanningApprovalPreview(brandName?: string) {
  return projectPlanningApprovalEmail({
    brandName: brandName?.trim() || "LeadForge Digital",
    approvalUrl: PLANNING_APPROVAL_PREVIEW_URL,
    document: buildPlanningApprovalPreviewDocument(),
  });
}

export function buildProjectDocumentationPreview(brandName?: string) {
  return projectDocumentationEmail({
    brandName: brandName?.trim() || "LeadForge Digital",
    projectName: "Integração CRM",
    clientName: "Cliente Exemplo Ltda",
    betaCompletedAt: new Date("2026-10-20T15:00:00.000Z"),
    warrantyDays: 30,
    warrantyEndsAt: new Date("2026-11-19T15:00:00.000Z"),
    fileName: "documentacao-integracao-crm-2026-10-20.pdf",
  });
}
