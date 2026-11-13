import type { SaasPackageCode } from "../saas-catalog/types";

/**
 * Etapa do CRM "SaaS Gestão" de uma organização — Feature-018.2.
 *
 * A etapa é PROJEÇÃO dos fatos da organização (assinatura, pacote, provisão),
 * nunca fonte de verdade: nada aqui decide plano, cobrança ou direito. Por isso
 * é uma função pura sobre fatos já lidos do banco, testável sem Postgres.
 *
 * Slugs: os mesmos da migration `20261114120000_crm_saas_gestao_erp_juridico`.
 */

export type SaasCrmStageSlug =
  | "saas_cadastro"
  | "saas_free_ativo"
  | "saas_plus"
  | "saas_premium"
  | "saas_em_risco"
  | "saas_cancelada";

type PaidStatus =
  | "pending_payment"
  | "active"
  | "past_due"
  | "cancel_at_period_end"
  | "read_only"
  | "suspended"
  | "ended"
  | "refunded"
  | "abandoned";

type PackageCode = SaasPackageCode;

export interface OrganizationCrmFacts {
  /** A provisão do Free foi concluída (a organização existe e opera). */
  provisioned: boolean;
  /** Assinaturas pagas da organização, em qualquer ordem. */
  subscriptions: readonly {
    status: PaidStatus;
    packageCode: PackageCode;
    createdAt: Date;
  }[];
  /** Pacote concedido pela equipe (simulado, sem cobrança), em qualquer ordem. */
  assignments: readonly {
    standing: Exclude<PaidStatus, "pending_payment" | "abandoned">;
    packageCode: PackageCode;
    createdAt: Date;
  }[];
}

/** Estados que ainda não são (ou nunca foram) um pacote pago em vigor. */
const NOT_A_PAID_STATE = new Set<PaidStatus>(["pending_payment", "abandoned"]);

function stageOfPaid(
  status: PaidStatus,
  packageCode: PackageCode,
): SaasCrmStageSlug | null {
  switch (status) {
    case "active":
      return packageCode === "premium" ? "saas_premium" : "saas_plus";
    case "past_due":
    case "cancel_at_period_end":
    case "read_only":
    case "suspended":
      return "saas_em_risco";
    case "ended":
    case "refunded":
      return "saas_cancelada";
    default:
      return null;
  }
}

/**
 * Regra: o fato mais recente do lado pago vence (assinatura ou pacote
 * concedido). Sem nenhum, a organização é Free ativo se foi provisionada, ou
 * Cadastro se ainda não.
 */
export function deriveSaasCrmStage(
  facts: OrganizationCrmFacts,
): SaasCrmStageSlug {
  const candidates = [
    ...facts.subscriptions
      .filter((s) => !NOT_A_PAID_STATE.has(s.status))
      .map((s) => ({
        at: s.createdAt,
        stage: stageOfPaid(s.status, s.packageCode),
      })),
    ...facts.assignments.map((a) => ({
      at: a.createdAt,
      stage: stageOfPaid(a.standing, a.packageCode),
    })),
  ].filter((c): c is { at: Date; stage: SaasCrmStageSlug } => c.stage !== null);

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.at.getTime() - a.at.getTime());
    return candidates[0]!.stage;
  }
  return facts.provisioned ? "saas_free_ativo" : "saas_cadastro";
}
