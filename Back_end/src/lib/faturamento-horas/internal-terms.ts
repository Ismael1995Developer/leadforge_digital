/**
 * Texto livre que vai ao cliente não pode revelar COMO o trabalho foi
 * executado (política de confidencialidade da execução): uso de IA, agentes,
 * modelos, ferramentas internas ou o nome de quem executou.
 *
 * Títulos de tarefa, assunto de chamado e nome de projeto são digitados por
 * pessoas e por agentes; o histórico NÃO é reescrito. Esta checagem só
 * BLOQUEIA o envio do extrato até alguém revisar o texto na origem.
 * Heurística de melhor esforço: a revisão humana continua necessária.
 */

const TERM_PATTERNS: Array<{ id: string; re: RegExp }> = [
  { id: "IA", re: /(^|[^\p{L}])(ia|a\.i\.|ai)([^\p{L}]|$)/iu },
  { id: "inteligencia-artificial", re: /intelig[eê]ncia\s+artificial/iu },
  { id: "agente", re: /\bagentes?\b/iu },
  {
    id: "modelo-ferramenta",
    re: /\b(claude|gpt|chatgpt|openai|anthropic|gemini|copilot|llm|prompt|mcp|bot)\b/iu,
  },
  { id: "executor", re: /\b(human|humano|executor)\b/iu },
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Devolve os IDs das categorias encontradas (nunca o texto), para o aviso não
 * repetir o dado interno. `names`: nomes de executores/agentes do tenant.
 */
export function findInternalTermLeaks(
  texts: string[],
  names: string[] = [],
): string[] {
  const found = new Set<string>();
  const nameRes = names
    .map((n) => n.trim())
    .filter((n) => n.length >= 3)
    .map((n) => new RegExp(escapeRe(n), "iu"));
  for (const text of texts) {
    if (!text) continue;
    for (const p of TERM_PATTERNS) if (p.re.test(text)) found.add(p.id);
    if (nameRes.some((re) => re.test(text))) found.add("nome-executor");
  }
  return [...found].sort();
}

export const INTERNAL_TERMS_MESSAGE =
  "O relatório cita termos internos da execução (uso de IA, agente, modelo ou nome de executor) em títulos ou nomes. Revise o texto na origem antes de enviar ao cliente.";
