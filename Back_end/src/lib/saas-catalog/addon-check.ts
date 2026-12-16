/**
 * Conferência dos recursos extras de uma oferta. Pura: sem banco, sem preço.
 *
 * Pega o extra que cobra e não entrega o que o nome promete:
 *  - o nome fala de um recurso e a métrica soma outro;
 *  - o módulo (ou a cota) não existe num plano que aceita o extra, então a soma
 *    não chega ao cliente;
 *  - a soma passa do teto que o LegisPro aplica, e o excedente se perde;
 *  - o extra libera um módulo que todos os planos aceitos já têm.
 */
import { addonOnlyMetrics } from "./draft-catalog";
import { addonLabelMetricConflict, metricLabel, moduleLabel } from "./labels";
import type { OfferSnapshot } from "./publication";
import type { AddonOffer } from "./types";

/**
 * Feature-074.9: extra que liga o fornecedor pago de monitoramento (SIJ) ou
 * soma cota dele. Fica fora de venda até custo por OAB, retroativo,
 * autorização de revenda e cotas serem confirmados. Quem já contratou
 * mantém (renovação não passa por aqui).
 */
const PAID_PROVIDER_METRICS = new Set(["sijOabs", "sijRetroMonths"]);

export function addonActivatesPaidProvider(
  addon: Pick<AddonOffer, "moduleKey" | "metric">,
): boolean {
  return (
    addon.moduleKey === "jur.sij" ||
    PAID_PROVIDER_METRICS.has(addon.metric ?? "")
  );
}

export type AddonIssueCode =
  | "LABEL_METRIC"
  | "MODULE_MISSING"
  | "METRIC_MISSING"
  | "OVER_CAP"
  | "NO_EFFECT";

export interface AddonIssue {
  key: string;
  code: AddonIssueCode;
  message: string;
}

/**
 * Tetos que o LegisPro aplica (`saas-legispro-bridge/modules.ts`). `included` é
 * o que todo escritório já tem sem o extra quando o plano não define a cota.
 */
const LEGISPRO_CAPS: Record<string, { max: number; included: number }> = {
  djenOabs: { max: 5, included: 1 },
  sijOabs: { max: 50, included: 0 },
  sijRetroMonths: { max: 12, included: 0 },
};

function checkAddon(
  key: string,
  addon: AddonOffer,
  snapshot: Pick<OfferSnapshot, "packages">,
  productKey: string,
): AddonIssue[] {
  const name = addon.label ?? key.replaceAll("_", " ");
  const issue = (code: AddonIssueCode, message: string): AddonIssue => ({
    key,
    code,
    message: `${name}: ${message}`,
  });
  const moduleIn = (code: (typeof addon.packages)[number]) =>
    snapshot.packages[code].find((m) => m.key === addon.moduleKey);

  if (addon.stack === "grant") {
    return addon.packages.every((code) => moduleIn(code))
      ? [
          issue(
            "NO_EFFECT",
            `os planos que aceitam este extra já têm o módulo ${moduleLabel(addon.moduleKey)}`,
          ),
        ]
      : [];
  }

  const metric = addon.metric ?? "";
  const out: AddonIssue[] = [];
  if (addonLabelMetricConflict(name, metric)) {
    out.push(
      issue(
        "LABEL_METRIC",
        `o nome não combina com o que ele soma (${metricLabel(metric)}); corrija o nome ou a cota`,
      ),
    );
  }
  const onlyByAddon = addonOnlyMetrics(productKey).some(
    (m) => m.moduleKey === addon.moduleKey && m.metric === metric,
  );
  for (const code of addon.packages) {
    const target = moduleIn(code);
    if (!target) {
      out.push(
        issue(
          "MODULE_MISSING",
          `o plano ${code} não tem o módulo ${moduleLabel(addon.moduleKey)}, e a soma não chega ao cliente`,
        ),
      );
      continue;
    }
    if (!onlyByAddon && !Object.hasOwn(target.limits, metric)) {
      out.push(
        issue(
          "METRIC_MISSING",
          `o módulo ${moduleLabel(addon.moduleKey)} do plano ${code} não define a cota ${metricLabel(metric)}`,
        ),
      );
      continue;
    }
    const cap =
      productKey === "erp_juridico" ? LEGISPRO_CAPS[metric] : undefined;
    if (!cap) continue;
    const start = target.limits[metric] ?? cap.included;
    const total = start + (addon.amount ?? 0) * (addon.maxUnits ?? 1);
    if (total > cap.max) {
      out.push(
        issue(
          "OVER_CAP",
          `no plano ${code} a soma chega a ${total}, mas o LegisPro aplica no máximo ${cap.max}`,
        ),
      );
    }
  }
  return out;
}

/** Problemas de todos os extras da oferta; lista vazia = tudo coerente. */
export function auditAddons(
  snapshot: Pick<OfferSnapshot, "packages" | "pricing">,
  productKey: string,
): AddonIssue[] {
  return Object.entries(snapshot.pricing?.addons ?? {}).flatMap(
    ([key, addon]) => checkAddon(key, addon, snapshot, productKey),
  );
}
