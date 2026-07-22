/**
 * Interpretação de séries recorrentes (Invoice.recurring) — função pura,
 * client-safe. Cada ocorrência de uma despesa/receita recorrente é uma linha
 * própria (a semente + um clone por mês, gerados de uma vez até dezembro por
 * materializeThroughYearEnd/materializeProposalYear — ver
 * lib/financeiro/repository.spawnNextOccurrence). Isso significa que, numa
 * série em andamento, a MAIORIA das ocorrências futuras já existe e a que
 * fica marcada como "ainda não gerou a próxima" (recurringSpawned: false) é
 * normalmente a mais distante no tempo, não a atual — ler direto por esse
 * flag pega o valor errado sempre que alguém edita uma ocorrência mais
 * próxima (ex.: reajuste de preço a partir do mês que vem).
 *
 * `currentOccurrencePerSeries` resolve isso: agrupa por `recurringGroupId`
 * (todas as ocorrências da mesma série) e escolhe, por série, a ocorrência
 * mais relevante AGORA — a mais recente já vencida/vigente, ou, se nenhuma
 * venceu ainda, a próxima a vencer. É essa ocorrência que reflete o valor
 * mais atual que alguém realmente edita no dia a dia.
 */

export interface RecurringSeriesRow {
  id: string;
  recurringGroupId: string | null;
  dueDate: Date;
}

export function currentOccurrencePerSeries<T extends RecurringSeriesRow>(
  rows: T[],
  now: Date = new Date(),
): T[] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = row.recurringGroupId ?? row.id;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }

  const result: T[] = [];
  for (const group of groups.values()) {
    result.push(pickCurrentOccurrence(group, now));
  }
  return result;
}

function pickCurrentOccurrence<T extends RecurringSeriesRow>(
  group: T[],
  now: Date,
): T {
  let latestPast: T | null = null;
  let earliestFuture: T | null = null;
  for (const row of group) {
    if (row.dueDate <= now) {
      if (!latestPast || row.dueDate > latestPast.dueDate) latestPast = row;
    } else {
      if (!earliestFuture || row.dueDate < earliestFuture.dueDate)
        earliestFuture = row;
    }
  }
  return latestPast ?? earliestFuture ?? group[0];
}
