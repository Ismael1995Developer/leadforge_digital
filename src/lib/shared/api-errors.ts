/**
 * Traduz a resposta de erro da API para uma frase que diz O QUE está errado.
 *
 * `handleApiError` e as rotas devolvem `{ error, issues }` — `issues` é o
 * array do Zod, com o caminho de cada campo recusado. As telas vinham
 * mostrando só o `error` ("Dados inválidos.") e jogando os `issues` fora, o
 * que transformava qualquer falha de validação numa caça ao tesouro: a
 * resposta sabia exatamente qual campo tinha falhado e ninguém contava.
 *
 * Não substitui a validação no cliente — serve para o que só o servidor sabe
 * recusar, e para o caso em que cliente e servidor discordam (foi assim que a
 * aba Operação ficou sem conseguir salvar: o payload dela nunca incluiu os
 * campos de preço que o schema exigia).
 */

/** Um `ZodIssue` como chega pelo JSON — só o que interessa para a mensagem. */
export interface ApiIssue {
  path?: (string | number)[];
  message?: string;
}

export interface ApiErrorBody {
  error?: string;
  issues?: ApiIssue[];
}

/**
 * Nomes que o usuário reconhece na tela. O que não estiver aqui aparece pelo
 * próprio nome do campo — feio, mas ainda assim melhor que "Dados inválidos.",
 * e nunca silencioso.
 */
const CAMPOS: Record<string, string> = {
  productiveHoursMonth: "Horas produtivas/mês",
  defaultMargin: "Margem padrão",
  minimumMargin: "Margem mínima",
  operationalReserve: "Reserva operacional",
  defaultTaxRate: "Impostos",
  defaultCommission: "Comissão",
  roundingMode: "Arredondamento",
  ticketOpenExposureLimitCents: "Limite de exposição",
  ticketTriageSlaHours: "Prazo de triagem",
  ticketTriagePresetHours: "Opções de prazo",
  ticketEstimatePresetMinutes: "Opções de estimativa do chamado",
  taskEstimateMaxMinutes: "Estimativa máxima por tarefa",
  planningDefaultMinutes: "Planejamento padrão",
  planningMaxMinutes: "Planejamento máximo",
  planningPresetMinutes: "Opções de planejamento",
  betaReserveDefaultMinutes: "Reserva do Beta",
  betaReservePresetMinutes: "Opções de reserva do Beta",
  warrantyDefaultDays: "Garantia após o Beta",
  warrantyPresetDays: "Opções de garantia",
};

/** Primeiro segmento do `path` — o campo; índices de array não interessam. */
function nomeDoCampo(issue: ApiIssue): string | null {
  const raiz = issue.path?.find((s) => typeof s === "string");
  if (typeof raiz !== "string") return null;
  return CAMPOS[raiz] ?? raiz;
}

/**
 * Mensagem final para a tela. Sem `issues` utilizáveis, devolve o `error` da
 * resposta (ou o `fallback`) — nunca uma string vazia.
 */
export function describeApiError(
  body: ApiErrorBody | null | undefined,
  fallback = "Erro ao salvar.",
): string {
  const base = body?.error?.trim() || fallback;
  const campos = (body?.issues ?? [])
    .map(nomeDoCampo)
    .filter((n): n is string => Boolean(n));
  const unicos = [...new Set(campos)];
  if (unicos.length === 0) return base;

  // Uma lista longa não ajuda ninguém: nomeia os primeiros e conta o resto.
  const MOSTRAR = 4;
  const nomeados = unicos.slice(0, MOSTRAR).join(", ");
  const resto = unicos.length - MOSTRAR;
  const lista = resto > 0 ? `${nomeados} e mais ${resto}` : nomeados;
  return `${base} Revise: ${lista}.`;
}
