/**
 * Resolução de range de datas dos filtros do Dashboard (hoje/7d/30d/mês/
 * customizado) + o range anterior de mesma duração, para comparação período
 * a período. Módulo separado de kpis.ts (que importa getActiveSpace/@/auth,
 * inutilizável fora do runtime de requisição do Next.js) só pra esta lógica
 * pura de datas ser testável isoladamente.
 */

export type DashboardRangePreset =
  | "today"
  | "7d"
  | "30d"
  | "current_month"
  | "previous_month"
  | "custom";

export interface DashboardKpiRange {
  start: Date;
  end: Date;
  /** Janela de mesma duração imediatamente anterior — base da comparação. */
  previousStart: Date;
  previousEnd: Date;
}

function startOfDay(d: Date): Date {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

function addDays(base: Date, n: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + n);
  return d;
}

/**
 * Resolve um preset (ou range customizado) num intervalo concreto + o
 * intervalo anterior de mesma duração, para a comparação período a período.
 */
export function resolveDashboardRange(
  preset: DashboardRangePreset,
  custom?: { start: Date; end: Date },
): DashboardKpiRange {
  const now = new Date();
  const today = startOfDay(now);
  let start: Date;
  let end: Date;

  switch (preset) {
    case "today":
      start = today;
      end = addDays(today, 1);
      break;
    case "7d":
      start = addDays(today, -6);
      end = addDays(today, 1);
      break;
    case "30d":
      start = addDays(today, -29);
      end = addDays(today, 1);
      break;
    case "current_month":
      start = new Date(now.getFullYear(), now.getMonth(), 1);
      end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      break;
    case "previous_month":
      start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      end = new Date(now.getFullYear(), now.getMonth(), 1);
      break;
    case "custom":
      if (!custom) throw new Error("Range customizado exige start/end.");
      start = startOfDay(custom.start);
      end = addDays(startOfDay(custom.end), 1); // inclui o dia final inteiro
      break;
  }

  const durationMs = end.getTime() - start.getTime();
  return {
    start,
    end,
    previousStart: new Date(start.getTime() - durationMs),
    previousEnd: start,
  };
}

/** Meia-noite de hoje + 1 dia (limite exclusivo "até agora, inclusive hoje"). */
export function endOfToday(): Date {
  return addDays(startOfDay(new Date()), 1);
}
