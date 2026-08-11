/**
 * Motor de Score de Oportunidade — 0 a 100.
 *
 * Determinístico e sem efeitos colaterais: as mesmas entradas produzem sempre
 * o mesmo resultado. Não faz I/O, não lê data/hora e NUNCA chama IA — é o
 * "Modo 2 (Fluxo de Bot)" do módulo, seguindo o mesmo princípio do motor
 * manual de planejamento-editorial.
 *
 * As regras vêm do banco (ProspectScoreRule), então adicionar um critério é
 * inserir uma linha — não alterar este arquivo. O que este arquivo define é
 * *como* uma regra é interpretada.
 *
 * Ponto de partida: toda empresa começa em BASE. Regras somam pontos quando
 * apontam oportunidade (não tem site, nota baixa) e subtraem quando apontam o
 * contrário (muitas avaliações = provavelmente já bem atendida).
 */

import type {
  EmpresaAvaliavel,
  Operador,
  RegraAplicada,
  RegraScore,
  ResultadoScore,
} from "./types";
import { OPERADORES_SEM_VALOR } from "./types";

/** Score inicial antes de aplicar qualquer regra. */
export const SCORE_BASE = 0;
export const SCORE_MIN = 0;
export const SCORE_MAX = 100;

/**
 * Resolve um caminho como "enrichment.hasSsl" sobre a empresa.
 *
 * Aceita apenas um nível de aninhamento (`enrichment.*`), que é o único que
 * existe hoje. Caminho desconhecido devolve `undefined` em vez de lançar: uma
 * regra mal configurada não pode derrubar a análise de um lote inteiro.
 */
export function resolverCampo(
  empresa: EmpresaAvaliavel,
  caminho: string,
): unknown {
  if (!caminho) return undefined;

  const partes = caminho.split(".");
  if (partes.length === 1) {
    return (empresa as Record<string, unknown>)[partes[0]];
  }
  if (partes.length === 2 && partes[0] === "enrichment") {
    return empresa.enrichment
      ? (empresa.enrichment as Record<string, unknown>)[partes[1]]
      : undefined;
  }
  return undefined;
}

/** Trata "", null, undefined e NaN como ausência de valor. */
function estaAusente(valor: unknown): boolean {
  if (valor === null || valor === undefined) return true;
  if (typeof valor === "string") return valor.trim() === "";
  if (typeof valor === "number") return Number.isNaN(valor);
  return false;
}

/**
 * Converte o `value` da regra (sempre string, porque vem do banco) para o tipo
 * do campo avaliado. Sem isso, comparar rating 3.2 com "4" daria falso.
 */
function coagir(bruto: string, referencia: unknown): unknown {
  if (typeof referencia === "number") {
    const n = Number(bruto);
    return Number.isNaN(n) ? bruto : n;
  }
  if (typeof referencia === "boolean") {
    return bruto === "true" || bruto === "1";
  }
  return bruto;
}

/** Compara dois valores numericamente quando ambos forem numéricos. */
function comparar(a: unknown, b: unknown): number | null {
  const na = typeof a === "number" ? a : Number(a);
  const nb = typeof b === "number" ? b : Number(b);
  if (Number.isNaN(na) || Number.isNaN(nb)) return null;
  return na === nb ? 0 : na > nb ? 1 : -1;
}

/**
 * Avalia uma regra isolada. Devolve `false` (regra não dispara) em qualquer
 * situação ambígua — nunca lança. Uma regra quebrada deve ser inerte, não
 * fatal.
 */
export function avaliarRegra(
  empresa: EmpresaAvaliavel,
  regra: RegraScore,
): boolean {
  const atual = resolverCampo(empresa, regra.field);
  const operador = regra.operator as Operador;

  if (operador === "exists") return !estaAusente(atual);
  if (operador === "missing") return estaAusente(atual);

  // Os demais operadores exigem valor de comparação.
  if (regra.value === null || regra.value === undefined) return false;
  // Campo ausente nunca satisfaz comparação — use `missing` para isso.
  if (estaAusente(atual)) return false;

  const esperado = coagir(regra.value, atual);

  switch (operador) {
    case "eq":
      return atual === esperado;
    case "neq":
      return atual !== esperado;
    case "contains":
      return String(atual)
        .toLowerCase()
        .includes(String(esperado).toLowerCase());
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const c = comparar(atual, esperado);
      if (c === null) return false;
      if (operador === "gt") return c > 0;
      if (operador === "gte") return c >= 0;
      if (operador === "lt") return c < 0;
      return c <= 0;
    }
    default:
      // Operador desconhecido (regra criada por versão futura): inerte.
      return false;
  }
}

/**
 * Aplica todas as regras e devolve o score final com o detalhamento.
 *
 * `bruto` é preservado antes de limitar entre 0 e 100 para que a configuração
 * possa ser diagnosticada: um bruto de 180 indica pesos mal calibrados, o que
 * ficaria invisível se só o valor limitado fosse guardado.
 */
export function calcularScore(
  empresa: EmpresaAvaliavel,
  regras: readonly RegraScore[],
): ResultadoScore {
  const aplicadas: RegraAplicada[] = [];
  let bruto = SCORE_BASE;

  for (const regra of regras) {
    if (!avaliarRegra(empresa, regra)) continue;
    bruto += regra.points;
    aplicadas.push({
      ruleId: regra.id,
      label: regra.label,
      points: regra.points,
    });
  }

  const score = Math.max(SCORE_MIN, Math.min(SCORE_MAX, bruto));
  return { score, bruto, aplicadas };
}

/**
 * Valida uma regra antes de salvar. Devolve a lista de problemas — vazia
 * significa válida. Fica aqui, e não só no Zod, porque é regra de domínio:
 * a coerência entre operador e valor vale para qualquer origem.
 */
export function validarRegra(regra: {
  field?: string;
  operator?: string;
  value?: string | null;
  points?: number;
}): string[] {
  const erros: string[] = [];

  if (!regra.field?.trim()) erros.push("Campo é obrigatório.");
  const op = regra.operator as Operador | undefined;
  if (!op) erros.push("Operador é obrigatório.");

  if (op && !OPERADORES_SEM_VALOR.includes(op)) {
    if (
      regra.value === null ||
      regra.value === undefined ||
      regra.value === ""
    ) {
      erros.push(`O operador "${op}" exige um valor de comparação.`);
    }
  }

  if (typeof regra.points !== "number" || Number.isNaN(regra.points)) {
    erros.push("Pontuação deve ser um número.");
  } else if (regra.points === 0) {
    erros.push("Pontuação zero não altera o score — use um valor diferente.");
  }

  return erros;
}

/**
 * Critérios iniciais sugeridos, espelhando os exemplos do módulo. Servem para
 * popular a configuração de um tenant novo; depois disso são editáveis pela
 * interface como qualquer outra regra.
 */
export const REGRAS_PADRAO: ReadonlyArray<Omit<RegraScore, "id">> = [
  {
    label: "Não possui site",
    field: "website",
    operator: "missing",
    points: 20,
  },
  {
    label: "Não possui WhatsApp",
    field: "whatsapp",
    operator: "missing",
    points: 15,
  },
  {
    label: "Nota do Google abaixo de 4,0",
    field: "rating",
    operator: "lt",
    value: "4",
    points: 10,
  },
  {
    label: "Site sem SSL",
    field: "enrichment.hasSsl",
    operator: "eq",
    value: "false",
    points: 15,
  },
  {
    label: "Site sem Meta Pixel",
    field: "enrichment.hasMetaPixel",
    operator: "eq",
    value: "false",
    points: 10,
  },
  {
    label: "Não possui Instagram",
    field: "instagram",
    operator: "missing",
    points: 10,
  },
  {
    label: "Mais de 100 avaliações",
    field: "reviewCount",
    operator: "gt",
    value: "100",
    points: -10,
  },
];
