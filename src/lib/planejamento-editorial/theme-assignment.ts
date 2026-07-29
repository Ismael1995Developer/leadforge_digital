/**
 * Casamento determinístico de temas (Etapa 4 do wizard sem IA) com os slots
 * de conteúdo já definidos (pilar + formato). Nunca gera título/legenda/
 * roteiro criativo — só usa exatamente o texto que o usuário digitou, ou o
 * placeholder padronizado quando não há tema compatível sobrando. Pura, sem
 * I/O, sem `Math.random`.
 */

import type { EditorialPlanItemFormat } from "./types";

export interface ThemeInput {
  id: string;
  text: string;
  /** `undefined` = serve para qualquer pilar. */
  pillar?: string;
  /** `undefined` ou `"any"` = serve para qualquer formato. */
  format?: EditorialPlanItemFormat | "any";
  relatedProduct?: string;
  mandatory: boolean;
  /** `undefined` = sem limite de uso (dentro do total de itens do plano). */
  maxUses?: number;
}

export interface ThemeSlot {
  pillar: string;
  format: EditorialPlanItemFormat;
}

export interface ThemeAssignmentResult {
  title: string;
  relatedProduct?: string;
  isPlaceholder: boolean;
  themeId?: string;
}

function matches(theme: ThemeInput, slot: ThemeSlot): boolean {
  if (theme.pillar && theme.pillar !== slot.pillar) return false;
  if (theme.format && theme.format !== "any" && theme.format !== slot.format)
    return false;
  return true;
}

/** Títulos padronizados exigidos pelo pedido original — usados quando não há tema disponível para o slot. */
function placeholderTitle(slot: ThemeSlot): string {
  if (slot.format === "REELS") return "Reel — definir roteiro";
  if (slot.format === "STORY") return "Story — definir conteúdo";
  return `Conteúdo ${slot.pillar.toLowerCase()} — preencher tema`;
}

/**
 * Distribui os temas pelos slots. Ordem determinística:
 * 1) temas marcados como obrigatórios ocupam o primeiro slot livre compatível
 *    (se nenhum slot compatível sobrar, o tema obrigatório fica sem uso —
 *    não é um erro bloqueante, o placeholder cobre a lacuna);
 * 2) para os slots restantes, escolhe entre os temas elegíveis (compatíveis e
 *    dentro do `maxUses`) o menos utilizado até então — empate preserva a
 *    ordem original da lista de temas;
 * 3) sem tema elegível, usa o placeholder padronizado (`isPlaceholder: true`).
 */
export function assignThemes(
  slots: ThemeSlot[],
  themes: ThemeInput[],
): ThemeAssignmentResult[] {
  const usage = new Map<string, number>(themes.map((t) => [t.id, 0]));
  const result = new Array<ThemeAssignmentResult | null>(slots.length).fill(
    null,
  );
  const usedSlotIndex = new Set<number>();

  const isAvailable = (theme: ThemeInput): boolean =>
    theme.maxUses === undefined || (usage.get(theme.id) ?? 0) < theme.maxUses;

  for (const theme of themes.filter((t) => t.mandatory)) {
    if (!isAvailable(theme)) continue;
    const idx = slots.findIndex(
      (slot, i) => !usedSlotIndex.has(i) && matches(theme, slot),
    );
    if (idx === -1) continue;
    result[idx] = {
      title: theme.text,
      relatedProduct: theme.relatedProduct,
      isPlaceholder: false,
      themeId: theme.id,
    };
    usedSlotIndex.add(idx);
    usage.set(theme.id, (usage.get(theme.id) ?? 0) + 1);
  }

  for (let i = 0; i < slots.length; i++) {
    if (usedSlotIndex.has(i)) continue;
    const slot = slots[i]!;
    const eligible = themes.filter((t) => matches(t, slot) && isAvailable(t));
    if (eligible.length === 0) {
      result[i] = { title: placeholderTitle(slot), isPlaceholder: true };
      continue;
    }
    eligible.sort((a, b) => (usage.get(a.id) ?? 0) - (usage.get(b.id) ?? 0));
    const chosen = eligible[0]!;
    result[i] = {
      title: chosen.text,
      relatedProduct: chosen.relatedProduct,
      isPlaceholder: false,
      themeId: chosen.id,
    };
    usedSlotIndex.add(i);
    usage.set(chosen.id, (usage.get(chosen.id) ?? 0) + 1);
  }

  return result as ThemeAssignmentResult[];
}
