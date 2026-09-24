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

import type { ProjectPlanStageCode, TaskStageOutcome } from "@prisma/client";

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
 * o que ela PRODUZ (o "depois", em texto/evidência) — os dois já existem em
 * `Task`, só o rótulo e o texto de apoio mudam conforme a etapa vinculada.
 *
 * QA e BETA (Rodada 3) ganham, ADEMAIS, um veredito ESTRUTURADO
 * (`Task.stageOutcome`, `STAGE_OUTCOME_ALLOWED` abaixo) — distinto de
 * `outcome`: `outcome` é a evidência em texto livre, `stageOutcome` é o
 * "aprovado/reprovado" em si, pra dar pra listar/filtrar sem parsear texto.
 * `stageOutcomeBlockLabel` (ausente nas demais etapas) é o título desse
 * bloco extra no formulário — nunca aparece fora de QA/BETA.
 */
export interface ProjectPlanStageFieldMeta {
  descriptionLabel: string;
  descriptionHelper: string;
  outcomeLabel: string;
  outcomeHelper: string;
  /** Título do bloco de veredito estruturado — só QA ("Resultado do
   *  teste") e BETA ("Resultado da homologação"). Ausente nas demais
   *  etapas: é o que faz o bloco não aparecer nelas. */
  stageOutcomeBlockLabel?: string;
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
    outcomeHelper:
      "Registre o que foi testado, o que passou/falhou e evidências (prints, logs, passos).",
    stageOutcomeBlockLabel: "Resultado do teste",
  },
  BETA: {
    descriptionLabel: "Objetivo da homologação",
    descriptionHelper: "Descreva o que o cliente vai validar neste beta.",
    outcomeLabel: "Feedback / resultado do beta",
    outcomeHelper:
      "Registre o retorno do cliente e ajustes pedidos, se houver.",
    stageOutcomeBlockLabel: "Resultado da homologação",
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
 * Valores de `Task.stageOutcome` aceitos por etapa (Rodada 3, §6) —
 * subconjuntos DISTINTOS: QA nunca aceita CHANGES_REQUESTED (é linguagem de
 * homologação com cliente, não de teste interno); BETA nunca aceita
 * REJECTED (Beta não "reprova", ele pede ajuste ou aceita). Etapa ausente
 * deste mapa (Backlog/Planejamento/Desenvolvimento/Garantia/Encerramento)
 * não aceita NENHUM valor — `stageOutcome` fica sempre `null` ali.
 */
export const STAGE_OUTCOME_ALLOWED: Partial<
  Record<ProjectPlanStageCode, readonly TaskStageOutcome[]>
> = Object.freeze({
  QA: ["PENDING", "APPROVED", "REJECTED"],
  BETA: ["PENDING", "APPROVED", "CHANGES_REQUESTED"],
});

/**
 * Autoridade real da regra do §6 — chamada no BACKEND (createTask/
 * updateTask), nunca só confiada à UI (que já filtra as opções do select,
 * mas isso não impede um PATCH direto). `null`/`undefined` sempre passam:
 * "não se aplica" é válido em QUALQUER etapa, inclusive QA/BETA antes do
 * primeiro veredito.
 */
export function validateStageOutcome(
  stageCode: ProjectPlanStageCode | null,
  stageOutcome: TaskStageOutcome | null | undefined,
): string | null {
  if (!stageOutcome) return null;
  const allowed = stageCode ? STAGE_OUTCOME_ALLOWED[stageCode] : undefined;
  if (!allowed) {
    return "Resultado de fase só se aplica a tarefas de QA ou Beta.";
  }
  if (!allowed.includes(stageOutcome)) {
    return "Resultado inválido para esta etapa.";
  }
  return null;
}

/** Etapa que carrega veredito estruturado (hoje QA e BETA). Derivado de
 *  `STAGE_OUTCOME_ALLOWED` — nunca uma segunda lista de codes. */
export function stageHasVerdict(
  stageCode: ProjectPlanStageCode | null | undefined,
): boolean {
  return Boolean(stageCode && STAGE_OUTCOME_ALLOWED[stageCode]);
}

/**
 * Rodada 4, §5 — Task OBRIGATÓRIA de QA/Beta não conclui sem veredito.
 * `null`/PENDING é "sem resultado": o trabalho de testar não terminou de
 * verdade enquanto ninguém disse se passou. Task QA/Beta NÃO obrigatória e
 * Task de qualquer outra etapa passam direto (comportamento anterior).
 * `stageOutcome` é o valor EFETIVO após a gravação (o enviado junto com o
 * status, senão o já persistido) — é isso que torna "concluir + veredito"
 * atômico num único PATCH.
 */
export function stageCompletionVerdictError(
  stageCode: ProjectPlanStageCode | null | undefined,
  required: boolean,
  stageOutcome: TaskStageOutcome | null | undefined,
): string | null {
  if (!required || !stageHasVerdict(stageCode)) return null;
  if (stageOutcome && stageOutcome !== "PENDING") return null;
  return stageCode === "QA"
    ? "Registre o resultado do teste antes de concluir a tarefa."
    : "Registre o resultado da homologação antes de concluir a tarefa.";
}

/**
 * Rodada 4, §6 — Task de QA/Beta CONCLUÍDA cujo veredito virou evidência
 * histórica: tem veredito gravado ou é obrigatória (uma obrigatória
 * concluída sem veredito, legado, também não pode sair do gate por edição).
 * Congelada = `stageOutcome` imutável, etapa imutável, obrigatoriedade não
 * pode ser desmarcada e a Task não volta a um status aberto. Nova tentativa
 * é sempre um reteste (Task nova), nunca a reescrita desta. Vale em
 * QUALQUER Space — não depende da regra de somente-leitura do MyFamily.
 */
export function isStageVerdictFrozen(t: {
  stageCode: ProjectPlanStageCode | null | undefined;
  isDone: boolean;
  stageOutcome: TaskStageOutcome | null | undefined;
  required: boolean;
}): boolean {
  return (
    t.isDone &&
    stageHasVerdict(t.stageCode) &&
    (Boolean(t.stageOutcome) || t.required)
  );
}

export const STAGE_VERDICT_FROZEN_MESSAGE =
  "Resultado de QA/Beta de uma tarefa concluída é histórico e não pode ser alterado — crie um reteste para uma nova tentativa.";

/**
 * Rodada 4, §7 — a tentativa `original` aceita um reteste? Devolve o motivo
 * da recusa ou `null`. Regra pura; o repositório checa tenant/espaço/
 * projeto/etapa e a unicidade do reteste vigente SOB o lock do projeto.
 */
export function retestEligibilityError(original: {
  stageCode: ProjectPlanStageCode | null | undefined;
  isDone: boolean;
  stageOutcome: TaskStageOutcome | null | undefined;
  ticketId: string | null;
  hasActiveRetest: boolean;
}): string | null {
  if (original.ticketId) {
    return "Tarefa de chamado não tem reteste de etapa.";
  }
  if (!stageHasVerdict(original.stageCode)) {
    return "Reteste só existe para tarefas de QA ou Beta.";
  }
  if (!original.isDone) {
    return "Só uma tentativa concluída pode ganhar reteste.";
  }
  if (original.stageOutcome === "APPROVED") {
    return "Tentativa aprovada não precisa de reteste.";
  }
  if (original.hasActiveRetest) {
    return "Esta tentativa já tem um reteste vigente.";
  }
  return null;
}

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
