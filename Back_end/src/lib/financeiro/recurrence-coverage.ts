/**
 * "Este mês já tem o título?" — regra PURA da recorrência (Bug-051).
 *
 * Antes, o motor só olhava a própria cadeia (`recurringSpawned`): um título
 * planejado, lançado à mão ou pela API no mesmo mês, não impedia a cópia da
 * série, e o mês ficava com dois. Agora um mês está COBERTO quando existe:
 *
 * - um título da própria série, mesmo CANCELADO: cancelar a ocorrência é dizer
 *   "este mês não", e recriá-la desfaria a decisão. Nada é reaberto; ou
 * - um avulso equivalente NÃO cancelado: lançado à parte (fora de série e sem
 *   origem automática), mesmo cliente, mesma descrição normalizada e mesma
 *   categoria quando os dois têm uma. Avulso cancelado não bloqueia.
 *
 * Excluído (`deletedAt`) nunca conta; a consulta já o deixa de fora, assim
 * como outro tenant, espaço ou tipo. O cliente entra na regra porque dois
 * clientes têm a mesma "Mensalidade" sem ser o mesmo título. Cobrança com
 * origem (proposta, contrato, fechamento, ferramenta, vínculo) nunca é avulso:
 * uma implantação com o nome da mensalidade não pode engolir a mensalidade.
 *
 * Mês coberto é PULADO, sem tocar no título que está lá; a série segue no
 * próximo mês livre.
 */

import { nextRecurringDueDate } from "@backend/lib/shared/recurrence";
import { isAfterEnd } from "./recurrence-end";
import { normalizeText } from "./sensitive";

export interface SeriesFacts {
  recurringGroupId: string | null;
  clientId: string | null;
  description: string;
  category: string | null;
}

export interface CoverageRow extends SeriesFacts {
  id: string;
  dueDate: Date;
  status: string;
  recurring: boolean;
  recurringSpawned: boolean;
  recurrenceManagedBy: string | null;
  proposalId: string | null;
  contractId: string | null;
  billingRunId: string | null;
  toolId: string | null;
  userSpaceRoleId: string | null;
}

/** Posição do mês na linha do tempo (UTC, como o vencimento é gravado). */
export function monthIndex(date: Date): number {
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

const sameText = (a: string, b: string) =>
  normalizeText(a).replace(/\s+/g, " ").trim() ===
  normalizeText(b).replace(/\s+/g, " ").trim();

export function isSeriesRow(series: SeriesFacts, row: CoverageRow): boolean {
  return (
    series.recurringGroupId !== null &&
    row.recurringGroupId === series.recurringGroupId
  );
}

/** Avulso que já representa a ocorrência daquele mês. */
export function isEquivalentStandalone(
  series: SeriesFacts,
  row: CoverageRow,
): boolean {
  if (row.status === "CANCELLED") return false;
  if (row.recurring || row.recurringGroupId || row.recurrenceManagedBy) {
    return false;
  }
  if (
    row.proposalId ||
    row.contractId ||
    row.billingRunId ||
    row.toolId ||
    row.userSpaceRoleId
  ) {
    return false;
  }
  if (row.clientId !== series.clientId) return false;
  if (!sameText(row.description, series.description)) return false;
  return (
    !row.category || !series.category || sameText(row.category, series.category)
  );
}

export type NextOccurrencePlan =
  /** Mês livre: criar aqui. */
  | { kind: "create"; dueDate: Date; previousDue: Date; skipped: string[] }
  /** A série já tem ocorrência viva no mês: seguir dela. */
  | {
      kind: "existing";
      row: CoverageRow;
      previousDue: Date;
      skipped: string[];
    }
  /** Nenhum mês livre no horizonte, ou a série chegou ao fim (Feature-080):
   *  esperar, sem marcar a semente — estender o fim a retoma daqui. */
  | { kind: "waiting"; skipped: string[] };

/**
 * Percorre a cadência a partir da semente até o primeiro mês livre.
 *
 * `allows(due, previousDue)` é o horizonte do chamador: `previousDue` é o
 * vencimento da posição anterior, que pode ser de um mês coberto. `rows` são
 * os títulos vivos ou cancelados do mesmo tenant, espaço e tipo, sem a semente.
 */
export function planNextOccurrence(input: {
  seed: SeriesFacts & { dueDate: Date; recurrenceEndDate: Date | null };
  months: number;
  anchorDay: number | null;
  rows: CoverageRow[];
  allows: (due: Date, previousDue: Date) => boolean;
}): NextOccurrencePlan {
  const { seed, months, anchorDay, rows, allows } = input;
  const skipped: string[] = [];
  let previousDue = seed.dueDate;
  // Termina sempre: `rows` é finita, e mês sem linha é "create" ou "waiting".
  while (true) {
    const dueDate = nextRecurringDueDate(previousDue, months, anchorDay);
    if (
      isAfterEnd(dueDate, seed.recurrenceEndDate) ||
      !allows(dueDate, previousDue)
    )
      return { kind: "waiting", skipped };
    const inMonth = rows.filter(
      (r) => monthIndex(r.dueDate) === monthIndex(dueDate),
    );
    const own = inMonth.filter((r) => isSeriesRow(seed, r));
    const live = own.filter((r) => r.status !== "CANCELLED");
    if (live.length) {
      const row = live.find((r) => r.recurring && !r.recurringSpawned);
      return { kind: "existing", row: row ?? live[0], previousDue, skipped };
    }
    const cover =
      own[0] ?? inMonth.find((r) => isEquivalentStandalone(seed, r));
    if (!cover) return { kind: "create", dueDate, previousDue, skipped };
    skipped.push(cover.id);
    previousDue = dueDate;
  }
}
