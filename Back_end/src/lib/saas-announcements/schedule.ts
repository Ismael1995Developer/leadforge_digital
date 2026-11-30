/**
 * Janela de datas do anúncio (Bug-036). Fonte única da regra "está dentro do
 * período?": o servidor usa em `isEligible` (o que o site e o painel do cliente
 * mostram) e o painel administrativo usa para dizer a situação REAL de um
 * anúncio "No ar" — antes o cartão dizia "No ar" só pelo status, e um anúncio
 * agendado ou vencido sumia do site sem explicação.
 *
 * Início é inclusivo e fim é exclusivo: às 10:00 em ponto um anúncio que
 * começa às 10:00 já está no ar, e um que termina às 10:00 já saiu.
 * Módulo puro (sem banco), seguro para componentes.
 */

export type ScheduleState = "SCHEDULED" | "LIVE" | "ENDED";

type When = Date | string | null | undefined;

function time(value: When): number | null {
  if (value === null || value === undefined) return null;
  const t = (value instanceof Date ? value : new Date(value)).getTime();
  return Number.isNaN(t) ? null : t;
}

export function scheduleState(
  window: { startsAt: When; endsAt: When },
  now: Date,
): ScheduleState {
  const at = now.getTime();
  const start = time(window.startsAt);
  const end = time(window.endsAt);
  if (start !== null && start > at) return "SCHEDULED";
  if (end !== null && end <= at) return "ENDED";
  return "LIVE";
}

/**
 * Situação de um aviso de manutenção na Gestão SaaS (Feature-064). Expirado
 * vence tudo (a entrega já parou); fora isso, desativado ou a janela.
 */
export function maintenanceState(
  row: { status: string; startsAt: When; endsAt: When },
  now: Date,
): "ACTIVE" | "SCHEDULED" | "EXPIRED" | "INACTIVE" {
  const state = scheduleState(row, now);
  if (state === "ENDED") return "EXPIRED";
  if (row.status !== "ACTIVE") return "INACTIVE";
  return state === "SCHEDULED" ? "SCHEDULED" : "ACTIVE";
}
