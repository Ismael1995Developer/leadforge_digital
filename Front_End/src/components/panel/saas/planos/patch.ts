/**
 * Monta o PATCH da aba Planos (Feature-019.3) a partir do rascunho original e
 * do que o Master editou. Parte pura: a tela só envia a INTENÇÃO; o servidor
 * reaplica sobre a última versão publicada e revalida tudo (offer-patch.ts).
 */

import type { OfferDraftView } from "@backend/lib/saas-catalog/offer-editing";
import type { OfferPatch } from "@backend/lib/saas-catalog/offer-patch";
import {
  SAAS_PACKAGE_LABEL,
  metricLabel,
  moduleLabel,
} from "@backend/lib/saas-catalog/labels";
import type { SaasPackageCode } from "@backend/lib/saas-catalog/types";

export type DraftPackages = OfferDraftView["packages"];
export type DraftPricing = Record<
  SaasPackageCode,
  { monthlyCents: number | null; yearlyCents: number | null }
>;

export const PACKAGE_CODES: SaasPackageCode[] = ["free", "plus", "premium"];
/** Mesma ordem do servidor ao copiar a definição de um módulo existente. */
const SOURCE_ORDER: SaasPackageCode[] = ["premium", "plus", "free"];

export function pricingOf(draft: OfferDraftView): DraftPricing {
  const price = (code: SaasPackageCode) => ({
    monthlyCents: draft.pricing?.packages[code]?.monthlyCents ?? null,
    yearlyCents: draft.pricing?.packages[code]?.yearlyCents ?? null,
  });
  return {
    free: price("free"),
    plus: price("plus"),
    premium: price("premium"),
  };
}

/** Definição de um módulo em outro pacote da MESMA versão (cópia para incluir). */
export function sourceModule(
  original: DraftPackages,
  pkg: SaasPackageCode,
  moduleKey: string,
): DraftPackages[SaasPackageCode][number] | undefined {
  for (const code of SOURCE_ORDER) {
    if (code === pkg) continue;
    const found = original[code].find((m) => m.moduleKey === moduleKey);
    if (found) return found;
  }
  return undefined;
}

export interface WorkingState {
  packages: DraftPackages;
  pricing: DraftPricing;
  /**
   * Basic pago (028.2): ligado = a versão publica preço para o Basic; desligado
   * = Basic gratuito (sem preço). Os valores só valem com o interruptor ligado.
   */
  basicPaid: boolean;
}

/** O Basic já tem preço na versão de origem? */
export function isBasicPaid(draft: OfferDraftView): boolean {
  return draft.pricing?.packages.free !== undefined;
}

export function buildOfferPatch(
  original: OfferDraftView,
  working: WorkingState,
): OfferPatch {
  const patch: OfferPatch = {};
  const originalPricing = pricingOf(original);

  // Basic: desligar o interruptor tira o preço (volta a gratuito).
  if (!working.basicPaid && isBasicPaid(original)) {
    patch.pricing = { ...patch.pricing, free: null };
  }

  for (const code of ["free", "plus", "premium"] as const) {
    if (code === "free" && !working.basicPaid) continue;
    const was = originalPricing[code];
    const now = working.pricing[code];
    if (now.monthlyCents === null) continue; // sem mensal não há o que publicar
    if (
      now.monthlyCents !== was.monthlyCents ||
      now.yearlyCents !== was.yearlyCents
    ) {
      patch.pricing = {
        ...patch.pricing,
        [code]: {
          monthlyCents: now.monthlyCents,
          yearlyCents: now.yearlyCents,
        },
      };
    }
  }

  for (const pkg of PACKAGE_CODES) {
    const before = original.packages[pkg];
    const after = working.packages[pkg];
    const add = after
      .filter((m) => !before.some((b) => b.moduleKey === m.moduleKey))
      .map((m) => m.moduleKey);
    const remove = before
      .filter((b) => !after.some((m) => m.moduleKey === b.moduleKey))
      .map((b) => b.moduleKey);
    if (add.length || remove.length) {
      patch.modules = {
        ...patch.modules,
        [pkg]: {
          ...(add.length ? { add } : {}),
          ...(remove.length ? { remove } : {}),
        },
      };
    }

    for (const mod of after) {
      const base =
        before.find((b) => b.moduleKey === mod.moduleKey) ??
        sourceModule(original.packages, pkg, mod.moduleKey);
      for (const [metric, amount] of Object.entries(mod.limits)) {
        if (base?.limits[metric] === amount) continue;
        patch.limits = {
          ...patch.limits,
          [pkg]: {
            ...patch.limits?.[pkg],
            [mod.moduleKey]: {
              ...patch.limits?.[pkg]?.[mod.moduleKey],
              [metric]: amount,
            },
          },
        };
      }
    }
  }
  return patch;
}

export function hasChanges(patch: OfferPatch): boolean {
  return Boolean(patch.pricing || patch.modules || patch.limits);
}

const brl = (cents: number | null) =>
  cents === null
    ? "—"
    : (cents / 100).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL",
      });

/** Frases da confirmação (a trilha do servidor registra a sua própria versão). */
export function describePatch(
  original: OfferDraftView,
  patch: OfferPatch,
  labels: Record<string, string> = SAAS_PACKAGE_LABEL,
): string[] {
  const lines: string[] = [];
  const originalPricing = pricingOf(original);
  if (patch.pricing?.free === null) {
    lines.push(
      `${labels.free}: deixa de ser pago (${brl(originalPricing.free.monthlyCents)} → gratuito)`,
    );
  }
  for (const code of ["free", "plus", "premium"] as const) {
    const edit = patch.pricing?.[code];
    if (!edit) continue;
    const was = originalPricing[code];
    const label = labels[code];
    if (edit.monthlyCents !== was.monthlyCents) {
      lines.push(
        `${label}: valor mensal ${brl(was.monthlyCents)} → ${brl(edit.monthlyCents)}`,
      );
    }
    if ((edit.yearlyCents ?? null) !== was.yearlyCents) {
      lines.push(
        `${label}: valor anual ${brl(was.yearlyCents)} → ${brl(edit.yearlyCents ?? null)}`,
      );
    }
  }
  for (const pkg of PACKAGE_CODES) {
    const label = labels[pkg];
    for (const key of patch.modules?.[pkg]?.add ?? []) {
      lines.push(`${label}: passa a incluir ${moduleLabel(key)}`);
    }
    for (const key of patch.modules?.[pkg]?.remove ?? []) {
      lines.push(`${label}: deixa de incluir ${moduleLabel(key)}`);
    }
    for (const [moduleKey, metrics] of Object.entries(
      patch.limits?.[pkg] ?? {},
    )) {
      const was = original.packages[pkg].find((m) => m.moduleKey === moduleKey);
      for (const [metric, amount] of Object.entries(metrics)) {
        lines.push(
          `${label} · ${moduleLabel(moduleKey)}: ${metricLabel(metric)} ${
            was?.limits[metric] ?? "—"
          } → ${amount}`,
        );
      }
    }
  }
  return lines;
}
