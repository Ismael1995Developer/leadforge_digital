/**
 * Dados de exemplo pro "Visualizar resultado" (§9) — nunca dados reais do
 * tenant. Cobre TODAS as categorias do registry, então o único jeito de uma
 * variável não resolver no preview é ela ser mesmo inválida (typo) ou
 * indisponível pro tipo de template (§3) — sinal útil, não um bug do preview.
 */

import type { TemplateVariableContext, VariableCategory } from "./registry";

export const PREVIEW_FIXTURE_CONTEXT: Required<TemplateVariableContext> = {
  user: { name: "Ismael (exemplo)", email: "ismael@exemplo.com" },
  task: {
    title: "Configurar ambiente (exemplo)",
    description: "Descrição de exemplo da tarefa",
    priority: "HIGH",
    dueDate: "2026-09-15",
    estimatedMinutes: 90,
  },
  client: {
    companyName: "SellFlux (exemplo)",
    contactName: "Contato de exemplo",
    email: "contato@exemplo.com",
  },
  project: {
    name: "Implantação SellFlux (exemplo)",
    startDate: "2026-09-01",
    endDate: "2026-10-01",
    status: "IN_PROGRESS",
  },
  meeting: { title: "Kickoff de projeto (exemplo)", startedAt: "2026-09-01" },
  ticket: {
    code: "MF-0001 (exemplo)",
    number: 1,
    subject: "Assunto de exemplo",
    type: "Suporte",
    priority: "MEDIUM",
  },
  deal: {
    title: "Negócio de exemplo",
    interest: "Serviço de interesse de exemplo",
    assigneeName: "Vendedor de exemplo",
  },
  proposal: { link: "https://exemplo.com/proposta/abc123" },
  space: { name: "Espaço de exemplo" },
  date: {},
};

/**
 * Recorte do fixture só com as categorias disponíveis pro template em
 * questão (§3) — assim o preview também respeita "essa categoria não existe
 * nesse fluxo", em vez de resolver tudo incondicionalmente.
 */
export function previewContextFor(
  categories: readonly VariableCategory[],
): TemplateVariableContext {
  const ctx: TemplateVariableContext = {};
  for (const cat of categories) {
    (ctx as Record<VariableCategory, unknown>)[cat] =
      PREVIEW_FIXTURE_CONTEXT[cat];
  }
  return ctx;
}
