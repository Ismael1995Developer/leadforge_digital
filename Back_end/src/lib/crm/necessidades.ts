/**
 * LeadForge Precifica — Fase 6: extração de necessidades a partir do
 * onboarding (§12). Função PURA e testável — recebe as respostas já
 * carregadas, não acessa banco. As regras mapeiam respostas específicas
 * (não as 99 perguntas) para áreas técnicas do catálogo (areas-tecnicas.ts),
 * priorizando os sinais mais diretos de necessidade (objetivo do projeto e
 * maior problema relatado) sobre inferências fracas.
 */

import type {
  OnboardingAnswers,
  OnboardingAnswerValue,
} from "../onboarding/types";

export interface NeedSignal {
  areaId: string;
  reason: string;
}

export interface NeedsExtractionResult {
  /** Áreas técnicas detectadas, sem duplicar. */
  technicalAreaIds: string[];
  /** Orçamento mensal extraído de q72_orcamentoMensal (texto livre), null se não informado/ilegível. */
  budgetMonthly: number | null;
  /** Todos os sinais que geraram as áreas — para exibir o "porquê" na UI. */
  signals: NeedSignal[];
}

/**
 * q17_objetivoProjeto (checkbox) — o sinal mais direto de necessidade.
 * Exportado: as chaves também servem de vocabulário controlado pro campo
 * `negocio.objetivoPrincipal` do Diagnóstico comercial (PR 4) — mesmo
 * vocabulário, nunca uma lista nova e desalinhada.
 */
export const OBJECTIVE_TO_AREA: Record<string, string> = {
  "Gerar Leads no WhatsApp": "trafego",
  "Gerar Formulários": "trafego",
  "Vendas no site": "trafego",
  "Tráfego para o site": "trafego",
  Agendamentos: "trafego",
  "Captação de pacientes - clientes": "trafego",
  "Gerar mais leads": "trafego",
  "Reconhecimento de marca": "estrategia",
  "Lançamento produto ou serviço": "estrategia",
  "Melhorar Google Meu Negócio": "estrategia",
  "Aumentar seguidores - engajamento": "conteudo",
  "Melhorar redes sociais": "conteudo",
  "Criar site ou landing page": "web",
  "Melhorar presença digital": "web",
  "Organizar CRM/comercial": "automacao",
  "Automatizar processos": "automacao",
  "Criar relatórios/indicadores": "automacao",
};

/**
 * q18_maiorProblema (checkbox) — dor relatada, reforça a necessidade.
 * Exportado pelo mesmo motivo de `OBJECTIVE_TO_AREA` — vocabulário
 * compartilhado com `negocio.principaisDores` do Diagnóstico (PR 4).
 */
export const PROBLEM_TO_AREA: Record<string, string> = {
  "Procurar Leads": "trafego",
  "Leads Ruins - desqualificados": "trafego",
  "Poucas Vendas": "trafego",
  "Baixa conversão no atendimento": "estrategia",
  "Falta de posicionamento": "estrategia",
  "Site ou landing page ruim": "web",
  "Falta de criativos": "design",
  "Não sabe mensurar resultados": "automacao",
};

function toArray(v: OnboardingAnswerValue | undefined): string[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

/**
 * Converte texto livre de valor monetário para número, tolerando formatos
 * variados de digitação manual ("R$ 2.000,00", "2000", "2.000", "2000,50").
 * Diferente de currencyToNumber (lib/currency.ts), que assume os últimos 2
 * dígitos são sempre centavos — convenção de máscara de INPUT progressivo,
 * incompatível com texto livre onde "2000" significa R$2000, não R$20.
 */
export function parseFreeTextCurrency(text: string | undefined): number | null {
  if (!text) return null;
  let cleaned = text.replace(/R\$/gi, "").trim();
  if (!cleaned) return null;
  if (cleaned.includes(",")) {
    // vírgula presente: ponto é separador de milhar, vírgula é decimal (padrão BR).
    cleaned = cleaned.replace(/\./g, "").replace(",", ".");
  } else {
    // só ponto (ou nenhum separador): ponto seguido de 3 dígitos = milhar;
    // caso contrário mantém como decimal (raro em respostas livres, mas seguro).
    cleaned = cleaned.replace(/\.(?=\d{3}(\D|$))/g, "");
  }
  const match = cleaned.match(/\d+(\.\d+)?/);
  if (!match) return null;
  const n = Number(match[0]);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Extrai necessidades estruturadas (áreas técnicas + orçamento) do onboarding (§12). */
export function extractNeedsFromOnboarding(
  answers: OnboardingAnswers,
): NeedsExtractionResult {
  const signals: NeedSignal[] = [];

  for (const opt of toArray(answers.q17_objetivoProjeto)) {
    const areaId = OBJECTIVE_TO_AREA[opt];
    if (areaId)
      signals.push({ areaId, reason: `Objetivo do projeto: "${opt}"` });
  }
  for (const opt of toArray(answers.q18_maiorProblema)) {
    const areaId = PROBLEM_TO_AREA[opt];
    if (areaId)
      signals.push({ areaId, reason: `Maior problema relatado: "${opt}"` });
  }
  if (answers.q30_possuiSite === "Não") {
    signals.push({ areaId: "web", reason: "Não possui site" });
  }
  if (answers.q35_usaCRM === "Não") {
    signals.push({ areaId: "automacao", reason: "Não usa CRM" });
  }
  if (answers.q19_possuiLogotipo === "Não") {
    signals.push({ areaId: "design", reason: "Não possui logotipo" });
  }

  const technicalAreaIds = [...new Set(signals.map((s) => s.areaId))];
  const budgetMonthly = parseFreeTextCurrency(
    typeof answers.q72_orcamentoMensal === "string"
      ? answers.q72_orcamentoMensal
      : undefined,
  );

  return { technicalAreaIds, budgetMonthly, signals };
}
