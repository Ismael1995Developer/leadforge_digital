/**
 * LeadForge Contratos — Fase 8: composição do objeto/escopo a partir de
 * TODOS os itens da proposta (antes, `buildObjectClause`/`renderTemplate`
 * só liam `proposal.items[0]` — itens além do primeiro não apareciam no
 * texto do contrato) e das cláusulas por serviço (§15). Funções puras, sem
 * I/O — usadas tanto por `template.ts` (fallback procedural) quanto por
 * `template-render.ts` (placeholders).
 */

import type { ProposalItem } from "@backend/lib/propostas/types";

const ROMAN = [
  "I",
  "II",
  "III",
  "IV",
  "V",
  "VI",
  "VII",
  "VIII",
  "IX",
  "X",
  "XI",
  "XII",
  "XIII",
  "XIV",
  "XV",
];

function roman(n: number): string {
  return ROMAN[n] ?? String(n + 1);
}

/** Nomes dos itens unidos por vírgula + "e" no último — vira o {{OBJETO_SERVICO}}. */
export function buildObjectServiceNames(items: ProposalItem[]): string {
  const names = items.map((i) => i.name).filter(Boolean);
  if (names.length === 0) return "Serviço contratado";
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;
}

/** Descrições de todos os itens concatenadas — vira o {{OBJETO_DESCRICAO}}. */
export function buildObjectDescription(items: ProposalItem[]): string {
  return items
    .map((i) => i.description)
    .filter((d): d is string => Boolean(d))
    .join("\n\n");
}

/** Lista numerada (algarismo romano) de entregáveis de TODOS os itens — {{ENTREGAVEIS}}. */
export function buildDeliverablesList(items: ProposalItem[]): string {
  const all = items.flatMap((i) => i.deliverables ?? []);
  if (!all.length) return "";
  return (
    "Os serviços abrangem:\n\n" +
    all
      .map(
        (d, i) =>
          `${roman(i)}. ${d.title}${d.description ? ` — ${d.description}` : ""};`,
      )
      .join("\n")
  );
}

export interface ServiceClauseAttachment {
  clauseId: string;
  title: string;
  content: string;
  order: number;
}

/**
 * Uma mesma cláusula pode estar atribuída a 2+ serviços presentes na mesma
 * proposta (ex.: "Confidencialidade e LGPD" em todo o catálogo) — dedupe por
 * clauseId (mantém a primeira ocorrência) e ordena pelo `order` de
 * atribuição.
 */
export function dedupeAndOrderClauses(
  attachments: ServiceClauseAttachment[],
): ServiceClauseAttachment[] {
  const seen = new Map<string, ServiceClauseAttachment>();
  for (const a of attachments) {
    if (!seen.has(a.clauseId)) seen.set(a.clauseId, a);
  }
  return [...seen.values()].sort((a, b) => a.order - b.order);
}

/**
 * Texto final das cláusulas por serviço — vira o {{CLAUSULAS_SERVICOS}}.
 * Cada cláusula é um bloco com título em CAIXA ALTA (o ContractPreview já
 * detecta e destaca linhas assim, mesma heurística das cláusulas fixas do
 * template — sem precisar de numeração sequencial "CLÁUSULA Nª").
 */
export function renderServiceClausesBlock(
  clauses: { title: string; content: string }[],
): string {
  if (!clauses.length) return "";
  return clauses
    .map((c) => `${c.title.trim().toUpperCase()}\n\n${c.content.trim()}`)
    .join("\n\n");
}

/**
 * Colapsa 3+ quebras de linha seguidas em exatamente 2 — necessário porque
 * placeholders como {{CLAUSULAS_SERVICOS}} podem resolver para "" (sem
 * cláusulas atribuídas), o que deixaria um parágrafo vazio no meio do
 * texto renderizado (ContractPreview separa parágrafos por "\n\n").
 */
export function normalizeBlankLines(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n");
}
