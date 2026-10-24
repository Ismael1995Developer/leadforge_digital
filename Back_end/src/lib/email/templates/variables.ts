/**
 * Allowlist tipada de variáveis por eventKey — Central de E-mails, Etapa 9A.
 *
 * Só chaves registradas. Sem traversal, sem process.env, sem objetos arbitrários.
 * Tipos controlam o contexto de interpolação (TEXT ≠ URL em href).
 */

import { isEmailEventKey, type EmailEventKey } from "@backend/lib/email/events";
import { BadRequestError } from "@backend/lib/api";
import { assertSafeHrefUrl } from "./sanitize";

export type TemplateVariableType = "TEXT" | "URL" | "EMAIL" | "DATE" | "MONEY";

export interface TemplateVariableDef {
  key: string;
  type: TemplateVariableType;
  label: string;
}

/** Variáveis do piloto `ticket.opened`. */
export const TICKET_OPENED_VARIABLE_DEFS: readonly TemplateVariableDef[] = [
  { key: "ticket.number", type: "TEXT", label: "Número da OS" },
  { key: "ticket.code", type: "TEXT", label: "Código" },
  { key: "ticket.protocol", type: "TEXT", label: "Protocolo" },
  { key: "ticket.subject", type: "TEXT", label: "Assunto" },
  { key: "ticket.description", type: "TEXT", label: "Descrição" },
  { key: "ticket.requesterName", type: "TEXT", label: "Nome do solicitante" },
  {
    key: "ticket.requesterEmail",
    type: "EMAIL",
    label: "E-mail do solicitante",
  },
  { key: "ticket.priority", type: "TEXT", label: "Prioridade" },
  { key: "brand.name", type: "TEXT", label: "Nome da marca" },
  { key: "panelUrl", type: "URL", label: "URL do painel (CTA)" },
] as const;

/**
 * Variáveis de `billing.charge_issued` — só campos do domínio real.
 * Invoice não tem `number`; a referência textual é `description`.
 */
export const BILLING_CHARGE_ISSUED_VARIABLE_DEFS: readonly TemplateVariableDef[] =
  [
    {
      key: "client.companyName",
      type: "TEXT",
      label: "Nome / razão social do Client",
    },
    {
      key: "billing.description",
      type: "TEXT",
      label: "Descrição / referência da fatura",
    },
    { key: "billing.amount", type: "MONEY", label: "Valor (BRL formatado)" },
    { key: "billing.dueDate", type: "DATE", label: "Vencimento (dd/mm/aaaa)" },
    {
      key: "billing.link",
      type: "URL",
      label: "Link público de pagamento (https)",
    },
    { key: "brand.name", type: "TEXT", label: "Nome da marca (Space)" },
  ] as const;

/** Compat Etapa 8 — lista de chaves. */
export const TICKET_OPENED_VARIABLES = TICKET_OPENED_VARIABLE_DEFS.map(
  (d) => d.key,
);

export const BILLING_CHARGE_ISSUED_VARIABLES =
  BILLING_CHARGE_ISSUED_VARIABLE_DEFS.map((d) => d.key);

/** Variáveis de `billing.payment_confirmed` — recibo sem link. */
export const BILLING_PAYMENT_CONFIRMED_VARIABLE_DEFS: readonly TemplateVariableDef[] =
  [
    {
      key: "client.companyName",
      type: "TEXT",
      label: "Nome / razão social do Client",
    },
    {
      key: "billing.description",
      type: "TEXT",
      label: "Descrição / referência da fatura",
    },
    { key: "billing.amount", type: "MONEY", label: "Valor (BRL formatado)" },
    { key: "billing.dueDate", type: "DATE", label: "Vencimento (dd/mm/aaaa)" },
    {
      key: "payment.date",
      type: "DATE",
      label: "Data do pagamento (dd/mm/aaaa)",
    },
    { key: "brand.name", type: "TEXT", label: "Nome da marca (Space)" },
  ] as const;

export const BILLING_PAYMENT_CONFIRMED_VARIABLES =
  BILLING_PAYMENT_CONFIRMED_VARIABLE_DEFS.map((d) => d.key);

/**
 * Variáveis de `client.welcome` — só campos do cadastro/branding reais.
 * Sem panelUrl: não há destino público único apropriado nesta etapa.
 */
export const CLIENT_WELCOME_VARIABLE_DEFS: readonly TemplateVariableDef[] = [
  {
    key: "client.companyName",
    type: "TEXT",
    label: "Nome / razão social do Client",
  },
  {
    key: "client.contactName",
    type: "TEXT",
    label: "Nome do contato",
  },
  { key: "brand.name", type: "TEXT", label: "Nome da marca (Space)" },
] as const;

export const CLIENT_WELCOME_VARIABLES = CLIENT_WELCOME_VARIABLE_DEFS.map(
  (d) => d.key,
);

/** Variáveis dos avisos internos de projeto (Etapa 13B). */
export const PROJECT_INTERNAL_VARIABLE_DEFS: readonly TemplateVariableDef[] = [
  { key: "project.name", type: "TEXT", label: "Nome do projeto" },
  { key: "brand.name", type: "TEXT", label: "Nome da marca (Space)" },
  { key: "panelUrl", type: "URL", label: "URL do projeto no painel" },
  {
    key: "project.stageCode",
    type: "TEXT",
    label: "Código da etapa (QA|BETA|WARRANTY)",
  },
] as const;

/** Variáveis tipadas de `ticket.execution_completed` (preview / futuro override). */
export const TICKET_EXECUTION_COMPLETED_VARIABLE_DEFS: readonly TemplateVariableDef[] =
  [
    { key: "ticket.protocol", type: "TEXT", label: "Protocolo do chamado" },
    { key: "ticket.subject", type: "TEXT", label: "Assunto do chamado" },
    { key: "task.title", type: "TEXT", label: "Título da tarefa" },
    {
      key: "task.completionReport",
      type: "TEXT",
      label: "Parecer da execução",
    },
    { key: "task.assigneeName", type: "TEXT", label: "Responsável" },
    { key: "task.completedAt", type: "DATE", label: "Data/hora da conclusão" },
    { key: "brand.name", type: "TEXT", label: "Nome da marca (Space)" },
  ] as const;

/** Comunicação manual do Help Desk (2E) — texto puro, nenhuma URL. */
export const TICKET_CLIENT_RESPONSE_VARIABLE_DEFS: readonly TemplateVariableDef[] =
  [
    { key: "ticket.protocol", type: "TEXT", label: "Protocolo" },
    { key: "ticket.title", type: "TEXT", label: "Título do chamado" },
    { key: "ticket.status", type: "TEXT", label: "Situação" },
    { key: "ticket.priority", type: "TEXT", label: "Prioridade" },
    { key: "ticket.requesterName", type: "TEXT", label: "Nome do solicitante" },
    { key: "ticket.assigneeName", type: "TEXT", label: "Responsável" },
    { key: "ticket.slaDueAt", type: "DATE", label: "Prazo para início" },
    {
      key: "ticket.reopenSlaDueAt",
      type: "DATE",
      label: "Prazo do novo parecer",
    },
    { key: "ticket.completionReport", type: "TEXT", label: "Parecer técnico" },
    {
      key: "ticket.closureReason",
      type: "TEXT",
      label: "Motivo do encerramento",
    },
    { key: "client.companyName", type: "TEXT", label: "Cliente" },
    { key: "space.name", type: "TEXT", label: "Nome do espaço" },
    { key: "date.today", type: "DATE", label: "Data de hoje" },
  ] as const;

const DEFS: Partial<Record<EmailEventKey, readonly TemplateVariableDef[]>> = {
  "ticket.opened": TICKET_OPENED_VARIABLE_DEFS,
  "ticket.client_response": TICKET_CLIENT_RESPONSE_VARIABLE_DEFS,
  "ticket.execution_completed": TICKET_EXECUTION_COMPLETED_VARIABLE_DEFS,
  "billing.charge_issued": BILLING_CHARGE_ISSUED_VARIABLE_DEFS,
  "billing.payment_confirmed": BILLING_PAYMENT_CONFIRMED_VARIABLE_DEFS,
  "client.welcome": CLIENT_WELCOME_VARIABLE_DEFS,
  "project.review_requested": PROJECT_INTERNAL_VARIABLE_DEFS.filter(
    (d) => d.key !== "project.stageCode",
  ),
  "project.approved": PROJECT_INTERNAL_VARIABLE_DEFS.filter(
    (d) => d.key !== "project.stageCode",
  ),
  "project.stage_completed": PROJECT_INTERNAL_VARIABLE_DEFS,
};

const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;
const HREF_PLACEHOLDER_RE =
  /href\s*=\s*(["'])\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}\1/gi;

export function listTemplateVariableDefs(
  eventKey: EmailEventKey,
): readonly TemplateVariableDef[] {
  return DEFS[eventKey] ?? [];
}

export function listAllowedTemplateVariables(
  eventKey: EmailEventKey,
): readonly string[] {
  return listTemplateVariableDefs(eventKey).map((d) => d.key);
}

export function getTemplateVariableDef(
  eventKey: EmailEventKey,
  path: string,
): TemplateVariableDef | undefined {
  return listTemplateVariableDefs(eventKey).find((d) => d.key === path);
}

export function isAllowedTemplateVariable(
  eventKey: EmailEventKey,
  path: string,
): boolean {
  return Boolean(getTemplateVariableDef(eventKey, path));
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/'/g, "&#39;");
}

/** Extrai caminhos `{{...}}` de um template. */
export function extractTemplateVariablePaths(template: string): string[] {
  const found = new Set<string>();
  const re = new RegExp(PLACEHOLDER_RE.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(template)) !== null) {
    found.add(m[1]!.trim());
  }
  return [...found];
}

export function assertTemplateVariablesAllowed(
  eventKey: EmailEventKey,
  template: string,
): void {
  for (const path of extractTemplateVariablePaths(template)) {
    if (!isAllowedTemplateVariable(eventKey, path)) {
      throw new BadRequestError(
        `Variável de template não permitida: {{${path}}}`,
      );
    }
  }
}

/**
 * Placeholders em `href="{{…}}"` exigem tipo URL.
 * Variável TEXT/EMAIL nunca vira URL automaticamente.
 */
export function assertHrefPlaceholdersAreUrls(
  eventKey: EmailEventKey,
  html: string,
): void {
  const re = new RegExp(HREF_PLACEHOLDER_RE.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const path = m[2]!.trim();
    const def = getTemplateVariableDef(eventKey, path);
    if (!def) {
      throw new BadRequestError(
        `Variável de template não permitida em href: {{${path}}}`,
      );
    }
    if (def.type !== "URL") {
      throw new BadRequestError(
        `Variável {{${path}}} é ${def.type} e não pode ser usada em href (somente URL).`,
      );
    }
  }
}

/**
 * Assunto: texto puro. Sem HTML, sem CR/LF (header injection), só allowlist.
 */
export function interpolateSubjectTemplate(
  template: string,
  eventKey: EmailEventKey,
  values: Record<string, string>,
): string {
  if (!isEmailEventKey(eventKey)) {
    throw new BadRequestError("Evento de e-mail desconhecido.");
  }
  if (/[<>]/.test(template)) {
    throw new BadRequestError("Assunto não pode conter HTML.");
  }
  if (/[\r\n\u0000]/.test(template)) {
    throw new BadRequestError(
      "Assunto contém caracteres de controle inválidos.",
    );
  }
  assertTemplateVariablesAllowed(eventKey, template);

  const allowed = new Set(listAllowedTemplateVariables(eventKey));
  const out = template.replace(PLACEHOLDER_RE, (_full, rawPath: string) => {
    const path = rawPath.trim();
    if (!allowed.has(path)) {
      throw new BadRequestError(
        `Variável de template não permitida: {{${path}}}`,
      );
    }
    const value = values[path] ?? "";
    if (/[\r\n\u0000]/.test(value)) {
      throw new BadRequestError("Valor de variável de assunto inválido.");
    }
    return value;
  });
  if (/[\r\n\u0000]/.test(out)) {
    throw new BadRequestError("Assunto resultante inválido.");
  }
  return out;
}

/**
 * Corpo HTML: href só com URL tipada; demais valores escapados como TEXT.
 */
export function interpolateBodyTemplate(
  template: string,
  eventKey: EmailEventKey,
  values: Record<string, string>,
): string {
  if (!isEmailEventKey(eventKey)) {
    throw new BadRequestError("Evento de e-mail desconhecido.");
  }
  const allowed = listAllowedTemplateVariables(eventKey);
  if (allowed.length === 0) {
    throw new BadRequestError(
      "Este evento ainda não possui allowlist de variáveis de template.",
    );
  }
  assertTemplateVariablesAllowed(eventKey, template);
  assertHrefPlaceholdersAreUrls(eventKey, template);

  let out = template.replace(
    HREF_PLACEHOLDER_RE,
    (_full, quote: string, rawPath: string) => {
      const path = rawPath.trim();
      const def = getTemplateVariableDef(eventKey, path);
      if (!def || def.type !== "URL") {
        throw new BadRequestError(
          `Variável {{${path}}} não pode ser usada em href.`,
        );
      }
      let safe: string;
      try {
        safe = assertSafeHrefUrl(values[path] ?? "");
      } catch {
        throw new BadRequestError(
          `Valor de {{${path}}} não é uma URL https/mailto segura.`,
        );
      }
      return `href=${quote}${escapeAttr(safe)}${quote}`;
    },
  );

  out = out.replace(PLACEHOLDER_RE, (_full, rawPath: string) => {
    const path = rawPath.trim();
    if (!isAllowedTemplateVariable(eventKey, path)) {
      throw new BadRequestError(
        `Variável de template não permitida: {{${path}}}`,
      );
    }
    const value = values[path] ?? "";
    if (/[\r\n\u0000]/.test(value)) {
      throw new BadRequestError("Valor de variável de template inválido.");
    }
    return escapeHtml(value);
  });

  return out;
}

/**
 * Interpola `{{chave}}` com allowlist (corpo — valores escapados).
 * Preferir `interpolateBodyTemplate` / `interpolateSubjectTemplate` no fluxo novo.
 */
export function interpolateTemplate(
  template: string,
  eventKey: EmailEventKey,
  values: Record<string, string>,
  opts: { escapeHtml?: boolean } = {},
): string {
  if (opts.escapeHtml === false) {
    return interpolateSubjectTemplate(template, eventKey, values);
  }
  return interpolateBodyTemplate(template, eventKey, values);
}
