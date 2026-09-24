/**
 * Etapas padrão de um projeto de software (MyFamily).
 *
 * Constante de código, no mesmo padrão de `CATEGORY_TECHNICAL_AREAS`
 * (lib/precifica) e de `external-addons/presets.ts`: é regra de negócio
 * estável, não dado que o admin cadastra. O que É configurável — horas de
 * planejamento e reserva do Beta — vem de `PricingSettings`, nunca daqui.
 *
 * O `code` é o contrato. Toda decisão posterior (projeto elegível a chamado,
 * janela de garantia, reserva de correção) pergunta pelo code, jamais pelo
 * label — que é livre pra ser renomeado na UI. Comparar por label é
 * exatamente o erro que `Service.categoryId` já evita no módulo de
 * precificação: "Beta" vira "Homologação" e a regra de cobrança some.
 */

import type { ProjectPlanStageCode } from "@prisma/client";

export interface ProjectPlanStageTemplateItem {
  code: ProjectPlanStageCode;
  label: string;
  /**
   * De onde sai a estimativa inicial desta etapa:
   * - `planning` / `betaReserve`: das configurações do espaço, congeladas na
   *   criação (snapshot — mudar a configuração depois não repreça projeto
   *   existente);
   * - `none`: sem estimativa; quem planeja preenche.
   */
  estimateFrom: "planning" | "betaReserve" | "none";
}

/** Ordem oficial. `position` é derivada do índice — não repita o número. */
export const PROJECT_PLAN_STAGE_TEMPLATE: readonly ProjectPlanStageTemplateItem[] =
  Object.freeze([
    { code: "BACKLOG", label: "Backlog / Levantamento", estimateFrom: "none" },
    {
      code: "PLANNING",
      label: "Planejamento técnico",
      estimateFrom: "planning",
    },
    { code: "DEVELOPMENT", label: "Desenvolvimento", estimateFrom: "none" },
    { code: "QA", label: "Testes internos / QA", estimateFrom: "none" },
    { code: "BETA", label: "Beta / Homologação", estimateFrom: "betaReserve" },
    { code: "WARRANTY", label: "Garantia", estimateFrom: "none" },
    { code: "CLOSING", label: "Encerramento", estimateFrom: "none" },
  ] satisfies ProjectPlanStageTemplateItem[]);

/** Só os tempos de que o template precisa — evita arrastar o DTO inteiro. */
export interface StageEstimateSettings {
  planningDefaultMinutes: number;
  betaReserveDefaultMinutes: number;
}

export interface BuiltStage {
  code: ProjectPlanStageCode;
  label: string;
  position: number;
  estimatedMinutes: number | null;
}

/**
 * Monta as etapas de um projeto novo a partir do template + das configurações
 * vigentes. Função PURA: recebe os minutos já resolvidos, não lê banco — é o
 * que torna o snapshot testável sem Postgres.
 *
 * `overrides` permite o responsável ajustar planejamento/reserva na criação
 * (dentro dos limites, validados por quem chama) sem que o template precise
 * saber de UI.
 */
export function buildDefaultStages(
  settings: StageEstimateSettings,
  overrides?: { planningMinutes?: number; betaReserveMinutes?: number },
): BuiltStage[] {
  const planning =
    overrides?.planningMinutes ?? settings.planningDefaultMinutes;
  const betaReserve =
    overrides?.betaReserveMinutes ?? settings.betaReserveDefaultMinutes;

  return PROJECT_PLAN_STAGE_TEMPLATE.map((item, index) => ({
    code: item.code,
    label: item.label,
    position: index,
    estimatedMinutes:
      item.estimateFrom === "planning"
        ? planning
        : item.estimateFrom === "betaReserve"
          ? betaReserve
          : null,
  }));
}

/**
 * Rótulo e texto de apoio de `description`/`outcome` da Task por etapa
 * (Rodada 2 — Tasks orientadas às etapas do Projeto). Chaveado pelo `code`,
 * nunca pelo label — mesmo princípio do resto deste arquivo.
 *
 * `description` é sempre o que a etapa PEDE (o "antes"); `outcome` é sempre
 * o que ela PRODUZ (o "depois"). Nenhum campo novo no banco: os dois já
 * existem em `Task` — só o rótulo e o texto de apoio mudam conforme a
 * etapa vinculada, os valores digitados continuam os mesmos dois campos de
 * sempre. QA e BETA ainda não têm veredito estruturado (Aprovado/Reprovado
 * é `Task.stageOutcome`, Rodada 3) — por ora só texto livre, como os
 * demais.
 */
export interface ProjectPlanStageFieldMeta {
  descriptionLabel: string;
  descriptionHelper: string;
  outcomeLabel: string;
  outcomeHelper: string;
}

export const PROJECT_PLAN_STAGE_FIELD_META: Record<
  ProjectPlanStageCode,
  ProjectPlanStageFieldMeta
> = Object.freeze({
  BACKLOG: {
    descriptionLabel: "Levantamento / ideia",
    descriptionHelper:
      "Registre o que deve ser pesquisado, avaliado ou explorado.",
    outcomeLabel: "Conclusões do levantamento",
    outcomeHelper:
      "Registre ferramentas avaliadas, alternativas, riscos e decisão resultante.",
  },
  PLANNING: {
    descriptionLabel: "Objetivo técnico",
    descriptionHelper: "Detalhes da tarefa...",
    outcomeLabel: "Plano / decisão técnica",
    outcomeHelper:
      "Registre arquitetura, módulos envolvidos, dependências, riscos e critérios de aceite.",
  },
  DEVELOPMENT: {
    descriptionLabel: "Tarefa de desenvolvimento",
    descriptionHelper: "Detalhes da tarefa...",
    outcomeLabel: "Notas de implementação",
    outcomeHelper:
      "Registre o que foi implementado, decisões tomadas e observações relevantes.",
  },
  QA: {
    descriptionLabel: "Cenário / objetivo do teste",
    descriptionHelper: "Descreva o que este teste cobre e como reproduzi-lo.",
    outcomeLabel: "Resultado / evidências do teste",
    // Sem veredito estruturado ainda (Aprovado/Reprovado é Task.stageOutcome,
    // Rodada 3) — o texto livre é o único registro do resultado por ora.
    outcomeHelper:
      "Registre o que foi testado, o que passou/falhou e evidências (prints, logs, passos).",
  },
  BETA: {
    descriptionLabel: "Objetivo da homologação",
    descriptionHelper: "Descreva o que o cliente vai validar neste beta.",
    outcomeLabel: "Feedback / resultado do beta",
    outcomeHelper:
      "Registre o retorno do cliente e ajustes pedidos, se houver.",
  },
  WARRANTY: {
    descriptionLabel: "Ocorrência / acompanhamento",
    descriptionHelper: "Descreva a ocorrência relatada durante a garantia.",
    outcomeLabel: "Solução / resultado",
    outcomeHelper: "Registre a causa e a solução aplicada.",
  },
  CLOSING: {
    descriptionLabel: "Atividade de encerramento",
    descriptionHelper: "Detalhes da tarefa...",
    outcomeLabel: "Registro de encerramento",
    outcomeHelper:
      "Registre pendências finais e o que foi entregue ao cliente.",
  },
});

/**
 * Identidade visual por etapa (Rodada 2, §5) — faixa lateral do card e badge
 * textual, no card e no formulário. Cor nunca é a única informação: o badge
 * sempre carrega o LABEL atual da etapa junto (editável por projeto — a cor
 * é só reforço visual do que o texto já diz).
 *
 * Centralizado aqui de propósito: nenhum componente decide cor de etapa
 * sozinho (o mesmo motivo de `PROJECT_PLAN_STAGE_TEMPLATE` existir — mudar a
 * paleta um dia é editar 7 linhas aqui, não caçar `switch` espalhado).
 *
 * Roxo/violeta fica de fora de propósito: é a cor do indicador "esta Task é
 * de projeto" (`ring-violet-400/60` no card) — usar de novo numa etapa
 * criaria ambiguidade entre "isto é de projeto" e "isto está na fase X".
 */
export interface ProjectPlanStageVisual {
  /** Faixa lateral fina do card — some a faixa por etiqueta da Task avulsa
   *  quando a Task é de projeto (a fase assume o lugar dela, nunca as duas
   *  ao mesmo tempo). */
  railClassName: string;
  /** Badge textual (fundo + texto) — mesmo padrão de `PRIORITY_STYLES` no
   *  card de Tarefa. */
  badgeClassName: string;
}

export const PROJECT_PLAN_STAGE_VISUAL: Record<
  ProjectPlanStageCode,
  ProjectPlanStageVisual
> = Object.freeze({
  BACKLOG: {
    railClassName: "bg-slate-400/60",
    badgeClassName: "bg-slate-500/15 text-slate-300",
  },
  PLANNING: {
    railClassName: "bg-blue-400/60",
    badgeClassName: "bg-blue-500/15 text-blue-300",
  },
  DEVELOPMENT: {
    railClassName: "bg-cyan-400/60",
    badgeClassName: "bg-cyan-500/15 text-cyan-300",
  },
  QA: {
    railClassName: "bg-amber-400/60",
    badgeClassName: "bg-amber-500/15 text-amber-300",
  },
  BETA: {
    railClassName: "bg-fuchsia-400/60",
    badgeClassName: "bg-fuchsia-500/15 text-fuchsia-300",
  },
  WARRANTY: {
    railClassName: "bg-emerald-400/60",
    badgeClassName: "bg-emerald-500/15 text-emerald-300",
  },
  CLOSING: {
    railClassName: "bg-teal-400/60",
    badgeClassName: "bg-teal-500/15 text-teal-300",
  },
});

/**
 * Valida as horas de planejamento contra o teto configurado. Devolve a
 * mensagem do erro ou `null` — quem chama decide se lança `BadRequestError`
 * (rota) ou exibe inline (UI), sem duplicar o texto.
 *
 * O piso é 1 minuto, não zero: §19 exige que todo projeto TENHA horas de
 * planejamento. Zero seria "não planejou", que é o que a regra proíbe.
 */
export function validatePlanningMinutes(
  minutes: number,
  maxMinutes: number,
): string | null {
  if (!Number.isInteger(minutes) || minutes < 1) {
    return "Informe as horas de planejamento do projeto.";
  }
  if (minutes > maxMinutes) {
    const maxHours = (maxMinutes / 60).toLocaleString("pt-BR");
    return `O planejamento não pode passar de ${maxHours}h. Ajuste o limite em Configurações → Precificação para usar mais.`;
  }
  return null;
}
