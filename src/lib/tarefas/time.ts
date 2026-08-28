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

/**
 * "Estimado × executado": `executado / estimado * 100`, arredondado — null
 * sem estimativas (nunca divide por zero). Fonte ÚNICA desta métrica —
 * reaproveitada por Jornada (`jornada/report.ts`, `JornadaView`) e por
 * Relatórios (`relatorios/tarefas-report.ts`); antes cada um recalculava
 * inline com a mesma fórmula copiada 3x.
 */
export function computeAdherencePercent(
  estimatedSeconds: number,
  trackedSeconds: number,
): number | null {
  return estimatedSeconds > 0
    ? Math.round((trackedSeconds / estimatedSeconds) * 100)
    : null;
}

/** "YYYY-MM-DD" + "HH:MM" (hora local do navegador) → ISO 8601 (UTC). Mesmo
 *  padrão de `toIso` em LancarHorasModal — usado pelo form de Tarefa pra
 *  combinar Prazo + Horário da recorrência (Fase 9) numa string só antes de
 *  enviar. `null` quando falta data ou hora, ou quando o resultado é
 *  inválido. */
export function combineDateAndTime(date: string, time: string): string | null {
  if (!date || !time) return null;
  const d = new Date(`${date}T${time}:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
