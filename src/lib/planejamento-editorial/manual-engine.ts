/**
 * Motor de planejamento SEM IA — orquestra quantidades, pilares, temas, datas
 * sazonais e regras de distribuição num plano determinístico. NUNCA importa
 * `./ai.ts`, `@anthropic-ai/sdk` nem faz chamada de rede — 100% cálculo local.
 * Dadas as mesmas entradas, sempre produz o mesmo resultado (sem
 * `Math.random`, sem timestamp no cálculo — só em metadados de auditoria).
 *
 * Ordem de prioridade das regras (não mude sem atualizar os testes):
 * 1) quantidades contratadas · 2) período · 3) datas sazonais obrigatórias ·
 * 4) datas bloqueadas · 5) máximo de publicações por dia · 6) intervalos
 * mínimos · 7) distribuição dos pilares · 8) formatos · 9) dias preferidos ·
 * 10) horários preferidos. Se as regras 1-6 não puderem ser satisfeitas
 * simultaneamente, o motor devolve um conflito em vez de salvar parcialmente.
 */

import { allocateCounts, sequenceByCounts } from "./pillar-allocation";
import {
  computeAvailableDates,
  scheduleDates,
  type DaySchedulingState,
  type ScheduleItemRequest,
} from "./date-scheduling";
import { assignThemes, type ThemeSlot } from "./theme-assignment";
import { buildSeasonalDateKey } from "./seasonal-relevance";
import type {
  ConflictRelaxationOption,
  DistributionConflict,
  DistributionShortfall,
  ManualWizardAnswers,
} from "./manual-types";
import type { EditorialPlanItemDraft, EditorialPlanItemFormat } from "./types";

export type ManualPlanResult =
  | { ok: true; items: EditorialPlanItemDraft[]; strategicSummary: string }
  | { ok: false; conflict: DistributionConflict };

const FORMAT_BY_SEASONAL_ACTION: Record<string, EditorialPlanItemFormat> = {
  post: "POST_FEED",
  reel: "REELS",
  story: "STORY",
  sequencia_combinada: "STORY",
};

const SEASONAL_PILLAR = "Datas sazonais";

interface PinnedSeasonalItem {
  date: string;
  format: EditorialPlanItemFormat;
  isContracted: boolean;
  seasonalDateId: string;
  seasonalDateName: string;
}

/** Etapa "reservar datas sazonais" (prioridade 3). Datas fora do período são descartadas — nunca entram no plano atual. */
function placeSeasonalItems(
  answers: ManualWizardAnswers,
): PinnedSeasonalItem[] {
  const { periodStart, periodEnd } = answers.periodo;
  const pinned: PinnedSeasonalItem[] = [];

  for (const selection of answers.datasSazonais.selections) {
    if (selection.action === "nao_usar") continue;
    if (selection.date < periodStart || selection.date > periodEnd) continue; // fora do período — não permitido

    const format = FORMAT_BY_SEASONAL_ACTION[selection.action];
    if (!format) continue;

    pinned.push({
      date: selection.date,
      format,
      isContracted: answers.datasSazonais.countsTowardQuota,
      seasonalDateId:
        selection.id || buildSeasonalDateKey(selection.date, selection.nome),
      seasonalDateName: selection.nome,
    });
  }

  return pinned.sort((a, b) => a.date.localeCompare(b.date));
}

function buildConflict(
  message: string,
  shortfalls: DistributionShortfall[],
  suggestions: ConflictRelaxationOption[],
): DistributionConflict {
  return { message, shortfalls, suggestions };
}

/**
 * Monta o planejamento completo por regras. Nunca lança por "não deu pra
 * cumprir as regras" — devolve `{ok:false, conflict}` nesse caso (quem chama
 * decide se relaxa alguma regra e tenta de novo, ou cancela).
 */
export function buildManualPlan(
  answers: ManualWizardAnswers,
): ManualPlanResult {
  const { quotas, periodo, distribuicao } = answers;

  // 1) Quantidades contratadas — quanto cada formato precisa no total.
  const totalByFormat: Record<EditorialPlanItemFormat, number> = {
    POST_FEED: quotas.posts,
    CARROSSEL: quotas.carousels,
    REELS: quotas.reels,
    STORY: quotas.stories,
  };

  // 2) Período — datas elegíveis já sem bloqueadas/reservadas/fim de semana/dia evitado (prioridades 2, 4).
  const availableDates = computeAvailableDates({
    periodStart: periodo.periodStart,
    periodEnd: periodo.periodEnd,
    blockedDates: distribuicao.blockedDates,
    reservedDates: distribuicao.reservedDates,
    allowWeekends: distribuicao.allowWeekends,
    avoidedWeekdays: distribuicao.avoidedWeekdays,
  });

  // 3) Datas sazonais obrigatórias — reservadas antes de tudo, sempre no dia exato escolhido
  //    (mesmo que caia num fim de semana evitado — a escolha do usuário pesa mais aqui).
  const seasonalItems = placeSeasonalItems(answers);
  const remainingByFormat = { ...totalByFormat };
  const preExisting = new Map<string, DaySchedulingState>();

  for (const item of seasonalItems) {
    if (item.isContracted) {
      if (remainingByFormat[item.format] > 0) {
        remainingByFormat[item.format] -= 1;
      } else {
        item.isContracted = false; // quota já esgotada — vira extra automaticamente
      }
    }
    const state = preExisting.get(item.date) ?? {
      mainCount: 0,
      hasPost: false,
      hasReel: false,
      hasStory: false,
    };
    if (
      item.format === "POST_FEED" ||
      item.format === "CARROSSEL" ||
      item.format === "REELS"
    ) {
      state.mainCount += 1;
    }
    if (item.format === "POST_FEED" || item.format === "CARROSSEL")
      state.hasPost = true;
    if (item.format === "REELS") state.hasReel = true;
    if (item.format === "STORY") state.hasStory = true;
    preExisting.set(item.date, state);
  }

  // Datas já usadas por pinos sazonais saem do pool de datas "livres" pro
  // agendamento normal, a menos que o dia ainda caiba mais um item principal
  // (maxPerDay) — deixamos o próprio scheduleDates decidir isso olhando
  // `preExisting`, então só removemos as que JÁ atingiram o teto.
  const freeDates = availableDates.filter((date) => {
    const state = preExisting.get(date);
    if (!state) return true;
    return state.mainCount < distribuicao.maxPerDay || !state.hasPost; // ainda pode receber Story, por exemplo
  });

  // 6/7) Pilares — percentual → quantidade exata (maiores restos) sobre o
  // total de itens NÃO-sazonais (o pilar "Datas sazonais" já é implícito nos
  // itens fixados acima, não entra na divisão percentual do resto).
  const remainingTotal = Object.values(remainingByFormat).reduce(
    (s, n) => s + n,
    0,
  );
  const pillarCounts = allocateCounts(
    answers.objetivosPilares.pillars.map((p) => ({
      key: p.pillar,
      percentage: p.percentage,
    })),
    remainingTotal,
  );
  const pillarOrder = answers.objetivosPilares.pillars.map((p) => p.pillar);
  const pillarSequence = sequenceByCounts(pillarCounts, pillarOrder);

  // 8) Formatos — mesma técnica de maiores restos + intercalação, agora por formato.
  const formatOrder: EditorialPlanItemFormat[] = [
    "POST_FEED",
    "CARROSSEL",
    "REELS",
    "STORY",
  ];
  const formatSequence = sequenceByCounts(
    {
      POST_FEED: remainingByFormat.POST_FEED,
      CARROSSEL: remainingByFormat.CARROSSEL,
      REELS: remainingByFormat.REELS,
      STORY: remainingByFormat.STORY,
    },
    formatOrder,
  ) as EditorialPlanItemFormat[];

  if (formatSequence.length !== pillarSequence.length) {
    // Não deveria acontecer (ambos somam `remainingTotal`), mas protege contra
    // um bug futuro em vez de gerar itens com pilar/formato undefined.
    return {
      ok: false,
      conflict: buildConflict(
        "Falha interna ao distribuir pilares e formatos — quantidades não bateram.",
        [],
        ["review_quantities", "cancelar"],
      ),
    };
  }

  // 5/6/9/10) Agenda as datas dos itens não-sazonais respeitando máximo por
  // dia, intervalos mínimos, coexistência de formatos e dias/horários preferidos.
  const scheduleRequests: ScheduleItemRequest[] = formatSequence.map(
    (format) => ({ format }),
  );
  const scheduleResult = scheduleDates(
    scheduleRequests,
    freeDates,
    preExisting,
    {
      preferredWeekdays: distribuicao.preferredWeekdays,
      maxPerDay: distribuicao.maxPerDay,
      minIntervalPostsDays: distribuicao.minIntervalPostsDays,
      minIntervalReelsDays: distribuicao.minIntervalReelsDays,
      allowStoryWithPost: distribuicao.allowStoryWithPost,
      allowReelWithPost: distribuicao.allowReelWithPost,
      preferredTimes: distribuicao.preferredTimes,
    },
    distribuicao.evenDistribution,
  );

  if (!scheduleResult.ok) {
    const scheduledByFormat: Record<EditorialPlanItemFormat, number> = {
      POST_FEED: 0,
      CARROSSEL: 0,
      REELS: 0,
      STORY: 0,
    };
    for (let i = 0; i < scheduleResult.scheduledCount; i++) {
      scheduledByFormat[formatSequence[i]!] += 1;
    }
    const shortfalls: DistributionShortfall[] = formatOrder
      .map((format) => ({
        format,
        needed: remainingByFormat[format],
        scheduled: scheduledByFormat[format],
      }))
      .filter((s) => s.scheduled < s.needed);

    return {
      ok: false,
      conflict: buildConflict(
        "Não foi possível encaixar todas as publicações no período com as regras atuais.",
        shortfalls,
        [
          "allow_multiple_per_day",
          "reduce_interval",
          ...(distribuicao.allowWeekends ? [] : (["allow_weekends"] as const)),
          "extend_period",
          "review_quantities",
          "cancelar",
        ],
      ),
    };
  }

  // 11) Temas — casa cada slot (pilar+formato) com um tema, ou placeholder.
  const themeSlots: ThemeSlot[] = formatSequence.map((format, i) => ({
    pillar: pillarSequence[i]!,
    format,
  }));
  const themeResults = assignThemes(themeSlots, answers.temas.themes);

  const nonSeasonalItems: EditorialPlanItemDraft[] = formatSequence.map(
    (format, i) => {
      const slot = scheduleResult.slots[i]!;
      const theme = themeResults[i]!;
      const productionDeadline = distribuicao.productionLeadDays
        ? shiftDate(slot.date, -distribuicao.productionLeadDays)
        : undefined;
      const approvalDeadline = distribuicao.approvalLeadDays
        ? shiftDate(slot.date, -distribuicao.approvalLeadDays)
        : undefined;

      return {
        date: slot.date,
        time: slot.time,
        format,
        channel: periodo.channels[0] ?? "INSTAGRAM",
        pillar: pillarSequence[i]!,
        objective: answers.objetivosPilares.primaryObjective,
        title: theme.title,
        relatedProduct: theme.relatedProduct,
        isContracted: true,
        status: theme.isPlaceholder ? "PENDENTE_CONTEUDO" : "RASCUNHO",
        hashtags: [],
        manuallyAdded: false,
        position: i,
        productionDeadline,
        approvalDeadline,
      } satisfies EditorialPlanItemDraft;
    },
  );

  const seasonalDraftItems: EditorialPlanItemDraft[] = seasonalItems.map(
    (item, i) => ({
      date: item.date,
      format: item.format,
      channel: periodo.channels[0] ?? "INSTAGRAM",
      pillar: SEASONAL_PILLAR,
      objective: answers.objetivosPilares.primaryObjective,
      title: item.seasonalDateName,
      isContracted: item.isContracted,
      status: "RASCUNHO",
      hashtags: [],
      seasonalDateId: item.seasonalDateId,
      seasonalDateName: item.seasonalDateName,
      manuallyAdded: false,
      position: nonSeasonalItems.length + i,
    }),
  );

  const allItems = [...seasonalDraftItems, ...nonSeasonalItems].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  allItems.forEach((item, i) => {
    item.position = i;
  });

  const pendingCount = allItems.filter(
    (i) => i.status === "PENDENTE_CONTEUDO",
  ).length;
  const strategicSummary =
    `Planejamento montado por regras (sem IA) para ${periodo.periodStart} a ${periodo.periodEnd}: ` +
    `${totalByFormat.POST_FEED} posts, ${totalByFormat.CARROSSEL} carrosséis, ${totalByFormat.REELS} reels, ` +
    `${totalByFormat.STORY} stories. Objetivo principal: ${answers.objetivosPilares.primaryObjective}.` +
    (pendingCount > 0
      ? ` ${pendingCount} item(ns) pendente(s) de conteúdo — preencha antes de publicar.`
      : "");

  return { ok: true, items: allItems, strategicSummary };
}

function shiftDate(iso: string, deltaDays: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + deltaDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
