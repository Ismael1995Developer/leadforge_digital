/**
 * Rascunho desatualizado — regra PURA.
 *
 * Compara as linhas congeladas de um DRAFT com as que a coleta geraria agora.
 * Qualquer diferença (sessão editada, taxa trocada, chamado reclassificado,
 * hora nova ou removida) impede a finalização até um "Recalcular" explícito.
 */

export interface LineFingerprintInput {
  sourceType: string;
  sourceId: string;
  workedSeconds: number | null;
  hourlyRateCents: number | null;
  amountCents: number;
  billable: boolean;
}

export type DraftDivergence =
  | { kind: "ADDED"; key: string }
  | { kind: "REMOVED"; key: string }
  | { kind: "CHANGED"; key: string };

const keyOf = (l: LineFingerprintInput) => `${l.sourceType}:${l.sourceId}`;

const valueOf = (l: LineFingerprintInput) =>
  [l.workedSeconds, l.hourlyRateCents, l.amountCents, l.billable].join("|");

export function diffDraftLines(
  stored: LineFingerprintInput[],
  fresh: LineFingerprintInput[],
): DraftDivergence[] {
  const before = new Map(stored.map((l) => [keyOf(l), valueOf(l)]));
  const after = new Map(fresh.map((l) => [keyOf(l), valueOf(l)]));
  const out: DraftDivergence[] = [];
  for (const [key, value] of before) {
    if (!after.has(key)) out.push({ kind: "REMOVED", key });
    else if (after.get(key) !== value) out.push({ kind: "CHANGED", key });
  }
  for (const key of after.keys()) {
    if (!before.has(key)) out.push({ kind: "ADDED", key });
  }
  return out;
}

export const STALE_DRAFT_MESSAGE =
  'O rascunho está desatualizado: sessões, taxas ou chamados mudaram depois de gerado. Use "Recalcular" e confira antes de finalizar.';
