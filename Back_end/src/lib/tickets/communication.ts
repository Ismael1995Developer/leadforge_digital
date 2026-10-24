/**
 * Comunicação manual do Help Desk (2E) — PURO, sem banco.
 *
 * Modelos fixos em código; o administrador ajusta assunto e texto antes de
 * enviar. O texto é PURO (nunca HTML): variáveis da allowlist da Central
 * (`ticket.client_response` em `email/templates/variables.ts`) são trocadas
 * numa única passada e só então o resultado inteiro é escapado. Valor que
 * contenha `{{…}}` nunca é expandido de novo.
 *
 * Destinatário, CC, remetente, Reply-To e cabeçalhos não fazem parte do
 * modelo: quem decide é o servidor (solicitante do chamado, evento NO_CC).
 */

import { BadRequestError } from "@backend/lib/api";
import { emailInfoRow, emailShell } from "@backend/lib/email/layout/shell";
import {
  assertTemplateVariablesAllowed,
  interpolateSubjectTemplate,
  listTemplateVariableDefs,
} from "@backend/lib/email/templates/variables";
import { escapeHtml } from "@backend/lib/shared/html";

export const COMMUNICATION_EVENT_KEY = "ticket.client_response" as const;

export const COMMUNICATION_SUBJECT_MAX = 160;
export const COMMUNICATION_BODY_MAX = 5000;

const SIGNATURE = "\n\nAtenciosamente,\nEquipe {{space.name}}";

export const COMMUNICATION_TEMPLATES = [
  {
    id: "recebimento",
    label: "Chamado recebido",
    subject: "Chamado {{ticket.protocol}} recebido",
    body:
      "Olá, {{ticket.requesterName}}.\n\nRecebemos o seu chamado {{ticket.protocol}} — {{ticket.title}} — e ele já está com a nossa equipe.\n\nSituação atual: {{ticket.status}}." +
      SIGNATURE,
  },
  {
    id: "pedido_informacoes",
    label: "Pedido de informações",
    subject: "Chamado {{ticket.protocol}}: precisamos de mais informações",
    body:
      "Olá, {{ticket.requesterName}}.\n\nPara seguir com o chamado {{ticket.protocol}} — {{ticket.title}}, precisamos de algumas informações:\n\n- \n\nAssim que recebermos o retorno, damos continuidade ao atendimento." +
      SIGNATURE,
  },
  {
    id: "atendimento_iniciado",
    label: "Atendimento em andamento",
    subject: "Chamado {{ticket.protocol}} em atendimento",
    body:
      "Olá, {{ticket.requesterName}}.\n\nO chamado {{ticket.protocol}} — {{ticket.title}} — está em atendimento.\n\nPrioridade: {{ticket.priority}}" +
      SIGNATURE,
  },
  {
    id: "previsao",
    label: "Previsão de início",
    subject: "Chamado {{ticket.protocol}}: previsão de atendimento",
    body:
      "Olá, {{ticket.requesterName}}.\n\nO chamado {{ticket.protocol}} — {{ticket.title}} — está na fila de atendimento.\n\nPrazo para início: {{ticket.slaDueAt}}" +
      SIGNATURE,
  },
  {
    id: "parecer",
    label: "Parecer técnico",
    subject: "Chamado {{ticket.protocol}}: parecer técnico",
    body:
      "Olá, {{ticket.requesterName}}.\n\nSegue o parecer técnico do chamado {{ticket.protocol}} — {{ticket.title}}:\n\n{{ticket.completionReport}}" +
      SIGNATURE,
  },
  {
    id: "reabertura",
    label: "Chamado reaberto",
    subject: "Chamado {{ticket.protocol}} reaberto",
    body:
      "Olá, {{ticket.requesterName}}.\n\nRecebemos o seu pedido de correção e o chamado {{ticket.protocol}} foi reaberto.\n\nNovo parecer até: {{ticket.reopenSlaDueAt}}" +
      SIGNATURE,
  },
  {
    id: "encerramento",
    label: "Informações do encerramento",
    subject: "Chamado {{ticket.protocol}}: encerramento",
    body:
      "Olá, {{ticket.requesterName}}.\n\nO chamado {{ticket.protocol}} — {{ticket.title}} — foi encerrado.\n\nMotivo: {{ticket.closureReason}}" +
      SIGNATURE,
  },
  {
    id: "mensagem_livre",
    label: "Mensagem livre",
    subject: "Atualização do chamado {{ticket.protocol}}",
    body: "Olá, {{ticket.requesterName}}.\n\n" + SIGNATURE,
  },
] as const;

export type CommunicationTemplateId =
  (typeof COMMUNICATION_TEMPLATES)[number]["id"];

export const COMMUNICATION_TEMPLATE_IDS = COMMUNICATION_TEMPLATES.map(
  (t) => t.id,
) as [CommunicationTemplateId, ...CommunicationTemplateId[]];

export function getCommunicationTemplate(id: string) {
  return COMMUNICATION_TEMPLATES.find((t) => t.id === id) ?? null;
}

/** Variáveis aceitas (chave + rótulo) — a tela mostra como ajuda. */
export function listCommunicationVariables(): Array<{
  key: string;
  label: string;
}> {
  return listTemplateVariableDefs(COMMUNICATION_EVENT_KEY).map((d) => ({
    key: d.key,
    label: d.label,
  }));
}

export const NOT_AVAILABLE = "Não disponível";

export interface CommunicationContext {
  protocol: string;
  title: string;
  statusLabel: string;
  priorityLabel: string;
  requesterName: string;
  assigneeName: string | null;
  slaDueAt: Date | null;
  reopenSlaDueAt: Date | null;
  completionReport: string | null;
  closureReasonLabel: string | null;
  clientName: string | null;
  spaceName: string;
  today: Date;
  timeZone: string;
}

function fmtDateTime(d: Date, timeZone: string): string {
  return d.toLocaleString("pt-BR", {
    timeZone,
    dateStyle: "short",
    timeStyle: "short",
  });
}

/** O que o solicitante lê no lugar do responsável. */
export const ASSIGNEE_PUBLIC_LABEL = "Equipe de atendimento";

/** Valores reais do chamado; o que não existe vira "Não disponível". */
export function communicationValues(
  c: CommunicationContext,
): Record<string, string> {
  const or = (v: string | null | undefined) =>
    v && v.trim() ? v.trim() : NOT_AVAILABLE;
  return {
    "ticket.protocol": c.protocol,
    "ticket.title": or(c.title),
    "ticket.status": c.statusLabel,
    "ticket.priority": c.priorityLabel,
    "ticket.requesterName": or(c.requesterName),
    // Quem executa é dado interno (política de confidencialidade da
    // execução): a variável existe só para não quebrar modelos já salvos e
    // sempre resolve para o rótulo genérico, nunca para o nome da pessoa.
    "ticket.assigneeName": ASSIGNEE_PUBLIC_LABEL,
    "ticket.slaDueAt": c.slaDueAt
      ? fmtDateTime(c.slaDueAt, c.timeZone)
      : NOT_AVAILABLE,
    "ticket.reopenSlaDueAt": c.reopenSlaDueAt
      ? fmtDateTime(c.reopenSlaDueAt, c.timeZone)
      : NOT_AVAILABLE,
    "ticket.completionReport": or(c.completionReport),
    "ticket.closureReason": or(c.closureReasonLabel),
    "client.companyName": or(c.clientName),
    "space.name": c.spaceName,
    "date.today": c.today.toLocaleDateString("pt-BR", { timeZone: c.timeZone }),
  };
}

const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export interface RenderedCommunication {
  subject: string;
  /** Texto final (variáveis trocadas), sem HTML. */
  text: string;
  /** E-mail completo (layout do sistema + texto escapado). */
  html: string;
}

/**
 * Valida e monta a mensagem. Lança `BadRequestError` para variável fora da
 * allowlist, HTML/CR/LF no assunto, caractere de controle ou tamanho.
 */
export function renderCommunication(
  input: { subject: string; body: string },
  values: Record<string, string>,
  layout: { brandName: string; protocol: string; title: string },
): RenderedCommunication {
  const subject = input.subject.trim();
  const body = input.body.replace(/\r\n?/g, "\n").trim();
  if (!subject) throw new BadRequestError("Informe o assunto.");
  if (!body) throw new BadRequestError("Informe o texto da mensagem.");
  if (subject.length > COMMUNICATION_SUBJECT_MAX) {
    throw new BadRequestError(
      `Assunto com mais de ${COMMUNICATION_SUBJECT_MAX} caracteres.`,
    );
  }
  if (body.length > COMMUNICATION_BODY_MAX) {
    throw new BadRequestError(
      `Texto com mais de ${COMMUNICATION_BODY_MAX} caracteres.`,
    );
  }
  if (CONTROL_RE.test(body)) {
    throw new BadRequestError(
      "O texto contém caracteres de controle inválidos.",
    );
  }

  // Assunto: valores achatados numa linha (parecer tem quebras), e o motor
  // da Central recusa HTML e CR/LF.
  const flat = Object.fromEntries(
    Object.entries(values).map(([k, v]) => [
      k,
      v.replace(/\s*[\r\n]+\s*/g, " "),
    ]),
  );
  const finalSubject = interpolateSubjectTemplate(
    subject,
    COMMUNICATION_EVENT_KEY,
    flat,
  ).slice(0, COMMUNICATION_SUBJECT_MAX * 2);

  assertTemplateVariablesAllowed(COMMUNICATION_EVENT_KEY, body);
  const text = body.replace(
    PLACEHOLDER_RE,
    (_m, key: string) => values[key.trim()] ?? "",
  );

  const paragraphs = text
    .split(/\n{2,}/)
    .map(
      (p) =>
        `<p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#333;">${escapeHtml(p).replace(/\n/g, "<br/>")}</p>`,
    )
    .join("");
  const rows = [
    emailInfoRow("Chamado", escapeHtml(layout.protocol)),
    emailInfoRow("Título", escapeHtml(layout.title || NOT_AVAILABLE)),
  ].join("");
  const inner = `
    <table role="presentation" width="100%" style="border-collapse:collapse;font-size:14px;margin-bottom:20px;">${rows}</table>
    ${paragraphs}`;

  return {
    subject: finalSubject,
    text,
    html: emailShell(
      `<p style="margin:8px 0 0;font-size:13px;opacity:.9;">${escapeHtml(layout.brandName)}</p>`,
      "Mensagem sobre o seu chamado",
      inner,
      "Mensagem enviada pela equipe de atendimento.",
    ),
  };
}

/** "maria@exemplo.com" → "ma•••@exemplo.com". Nunca o endereço inteiro. */
export function maskRecipient(email: string | null | undefined): string {
  const e = email?.trim() ?? "";
  const at = e.lastIndexOf("@");
  if (at < 1) return NOT_AVAILABLE;
  return `${e.slice(0, Math.min(2, at))}•••${e.slice(at)}`;
}
