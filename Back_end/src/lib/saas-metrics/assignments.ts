/**
 * Concessões simuladas da equipe → contratos das métricas (Feature-020.2).
 * Parte PURA. Cada concessão é uma linha nova no histórico (`SaasPackageAssignment`
 * é só de inserção); o contrato nasce na primeira linha paga e acaba numa
 * linha `ended`/`refunded`, na troca de pacote ou quando o prazo vence.
 */

import type { SaasPackageCode } from "../saas-catalog/types";
import type { MetricsContractStatus, SaasMetricsContract } from "./types";

export interface AssignmentRow {
  id: string;
  organizationId: string;
  organizationName: string;
  productId: string;
  packageCode: SaasPackageCode;
  standing: string;
  periodEndsAt: Date | null;
  createdAt: Date;
  /** Valor mensal do pacote na versão concedida; null = sem preço. */
  monthlyCents: number | null;
}

const LIVE = new Set([
  "active",
  "past_due",
  "cancel_at_period_end",
  "read_only",
  "suspended",
]);

export function contractsFromAssignments(
  rows: readonly AssignmentRow[],
  now: Date,
): SaasMetricsContract[] {
  const groups = new Map<string, AssignmentRow[]>();
  for (const row of rows) {
    const key = `${row.organizationId}:${row.productId}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  const contracts: SaasMetricsContract[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    let open: SaasMetricsContract | null = null;

    for (const row of group) {
      if (LIVE.has(row.standing)) {
        if (open && open.packageCode !== row.packageCode) {
          // Troca de pacote: o contrato anterior acaba e outro começa.
          open.status = "ended";
          open.endedAt = row.createdAt;
          contracts.push(open);
          open = null;
        }
        if (!open) {
          open = {
            id: row.id,
            organizationId: row.organizationId,
            organizationName: row.organizationName,
            packageCode: row.packageCode,
            monthlyCents: row.monthlyCents,
            status: row.standing as MetricsContractStatus,
            startedAt: row.createdAt,
            endedAt: null,
            simulated: true,
          };
        } else {
          open.status = row.standing as MetricsContractStatus;
        }
        // Prazo vencido sem renovação: o direito acabou na data do prazo.
        if (row.periodEndsAt && row.periodEndsAt.getTime() <= now.getTime()) {
          open.status = "ended";
          open.endedAt = row.periodEndsAt;
          contracts.push(open);
          open = null;
        }
      } else if (open) {
        open.status = "ended";
        open.endedAt = row.createdAt;
        contracts.push(open);
        open = null;
      }
    }
    if (open) contracts.push(open);
  }
  return contracts;
}
