/**
 * Formatação de tempo compartilhada pelo módulo de Tarefas e pela Jornada.
 * Mantida isolada para ser fácil de copiar/reutilizar entre espaços.
 */

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Relógio de cronômetro sempre em horas:minutos:segundos (HH:MM:SS).
 * Usado no cronômetro ativo, nos cards e no dock de timers.
 */
export function fmtClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

/**
 * Duração legível e compacta ("2h 15min", "45min", "30s") — para resumos e KPIs
 * da Jornada onde o relógio cheio polui.
 */
export function fmtDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  if (s === 0) return "0min";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}min`);
  if (h === 0 && m === 0 && sec > 0) parts.push(`${sec}s`);
  return parts.join(" ");
}

/** Converte minutos (tempo estimado) em duração legível. */
export function fmtMinutes(minutes: number): string {
  return fmtDuration(minutes * 60);
}
