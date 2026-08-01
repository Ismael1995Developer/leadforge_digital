/**
 * Provedores de IA do Prospect AI — camada desacoplada.
 *
 * A análise do "Modo 1" não conhece provedor: recebe um `ProvedorAnalise` e
 * chama `analisar()`. Trocar Ollama por Claude, ou adicionar outro, é
 * registrar uma implementação — nenhum consumidor muda.
 *
 * Por que Ollama é o padrão: prospecção processa lotes grandes, e uma análise
 * por empresa em provedor pago vira custo relevante rápido. O Ollama roda
 * local e custa zero por chamada. A contrapartida é a latência: ~1 min por
 * empresa em modelo 7B, o que exige execução em fila (nunca no ciclo de
 * request). Para volume pequeno com qualidade máxima, o provedor Claude
 * continua disponível.
 */

import type { EmpresaAvaliavel } from "../types";

/** Saída estruturada exigida da IA, independente de provedor. */
export interface AnaliseIA {
  summary: string;
  strengths: string[];
  weaknesses: string[];
  opportunities: string[];
  risks: string[];
  recommendations: string[];
  conversionProbability: number;
  priority: "baixa" | "media" | "alta";
  nextSteps: string[];
}

export interface ProvedorAnalise {
  readonly id: string;
  readonly nome: string;
  /** Modelo efetivamente usado — registrado junto do resultado, para auditoria. */
  readonly modelo: string;
  /** Custo por análise em centavos; 0 para execução local. */
  readonly custoCentavos: number;
  estaConfigurado(): boolean;
  analisar(empresa: EmpresaAvaliavel): Promise<AnaliseIA>;
}

const PRIORIDADES = ["baixa", "media", "alta"] as const;

/**
 * Normaliza a resposta do modelo. LLMs erram forma com frequência — devolvem
 * string onde se pediu lista, número fora de faixa, prioridade em inglês.
 * Corrigir aqui evita espalhar defensividade por todo o módulo, e garante que
 * o que chega ao banco sempre satisfaz o tipo declarado.
 */
export function normalizarAnalise(bruto: unknown): AnaliseIA {
  const o = (bruto ?? {}) as Record<string, unknown>;

  const lista = (v: unknown): string[] => {
    if (Array.isArray(v)) {
      return v.map((x) => String(x).trim()).filter(Boolean);
    }
    if (typeof v === "string" && v.trim()) return [v.trim()];
    return [];
  };

  const prob = Number(o.conversionProbability);
  const probabilidade = Number.isFinite(prob)
    ? Math.max(0, Math.min(100, Math.round(prob)))
    : 0;

  const prioridadeBruta = String(o.priority ?? "")
    .trim()
    .toLowerCase()
    // Aceita as variações mais comuns em inglês e com acento.
    .replace("média", "media")
    .replace("low", "baixa")
    .replace("medium", "media")
    .replace("high", "alta");

  const priority = (PRIORIDADES as readonly string[]).includes(prioridadeBruta)
    ? (prioridadeBruta as AnaliseIA["priority"])
    : "media";

  return {
    summary: typeof o.summary === "string" ? o.summary.trim() : "",
    strengths: lista(o.strengths),
    weaknesses: lista(o.weaknesses),
    opportunities: lista(o.opportunities),
    risks: lista(o.risks),
    recommendations: lista(o.recommendations),
    conversionProbability: probabilidade,
    priority,
    nextSteps: lista(o.nextSteps),
  };
}

/**
 * Monta o prompt a partir dos dados reais da empresa.
 *
 * Só entram campos presentes — mandar "site: null" convida o modelo a
 * inventar. O que falta é declarado explicitamente como ausente, porque
 * ausência de site ou WhatsApp É o sinal comercial que queremos avaliar.
 */
export function montarPrompt(empresa: EmpresaAvaliavel): string {
  const linhas: string[] = [];
  const add = (rotulo: string, valor: unknown) => {
    if (valor === null || valor === undefined || valor === "") return;
    linhas.push(`${rotulo}: ${String(valor)}`);
  };

  add("Nome", empresa.name);
  add("Categoria", empresa.category ?? empresa.segment);
  add("Cidade", empresa.city);
  add("Estado", empresa.state);
  add("Nota no Google", empresa.rating);
  add("Quantidade de avaliações", empresa.reviewCount);

  linhas.push(`Site: ${empresa.website ? empresa.website : "NÃO POSSUI"}`);
  linhas.push(`WhatsApp: ${empresa.whatsapp ? "possui" : "NÃO POSSUI"}`);
  linhas.push(`Instagram: ${empresa.instagram ? "possui" : "NÃO POSSUI"}`);

  const e = empresa.enrichment;
  if (e) {
    if (e.hasSsl !== undefined) {
      linhas.push(`Site com SSL: ${e.hasSsl ? "sim" : "não"}`);
    }
    if (e.hasMetaPixel !== undefined) {
      linhas.push(`Meta Pixel: ${e.hasMetaPixel ? "sim" : "não"}`);
    }
    if (e.hasAnalytics !== undefined) {
      linhas.push(`Google Analytics: ${e.hasAnalytics ? "sim" : "não"}`);
    }
    if (e.siteScore != null) {
      linhas.push(`Nota técnica do site (0-100): ${e.siteScore}`);
    }
  }

  return [
    "Você é um analista comercial de uma agência de marketing digital.",
    "Analise a empresa abaixo como oportunidade de venda de serviços digitais.",
    "",
    linhas.join("\n"),
    "",
    "Baseie-se APENAS nos dados acima. Não invente informações, números,",
    "clientes ou resultados que não estejam listados.",
    "",
    "Responda em português do Brasil, APENAS com JSON válido, com as chaves:",
    "summary (string), strengths (array de string), weaknesses (array),",
    "opportunities (array), risks (array), recommendations (array),",
    "conversionProbability (número de 0 a 100),",
    'priority (exatamente "baixa", "media" ou "alta"), nextSteps (array).',
  ].join("\n");
}
