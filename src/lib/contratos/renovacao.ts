/**
 * LeadForge Contratos — Fase 9: renovação automática (§16). Funções puras
 * — client-safe.
 */

import type { ContractStatus } from "@prisma/client";

/** Antecedência (dias) com que a renovação passa a ser gerada antes do
 *  vencimento do contrato — mesmo princípio de CHARGE_LEAD_DAYS em
 *  lib/cobranca, mas um número próprio (a janela de renovação de contrato
 *  não precisa coincidir com a de aviso de cobrança). */
export const RENEWAL_LEAD_DAYS = 7;

export interface RenewableContract {
  autoRenew: boolean;
  status: ContractStatus;
  endDate: Date | string;
}

/**
 * True quando o contrato deve ser renovado agora: assinado, com renovação
 * automática ligada, e o vencimento já está dentro da janela de
 * antecedência (ou já passou). Depois de renovar, `endDate` avança um
 * ciclo inteiro (mesmo padrão de `Invoice.recurringSpawned`) — a própria
 * data futura já impede uma segunda renovação no mesmo ciclo, sem precisar
 * de uma flag extra de controle.
 */
export function isDueForRenewal(
  contract: RenewableContract,
  today: Date = new Date(),
): boolean {
  if (!contract.autoRenew || contract.status !== "SIGNED") return false;
  const endDate =
    typeof contract.endDate === "string"
      ? new Date(contract.endDate)
      : contract.endDate;
  const leadMs = RENEWAL_LEAD_DAYS * 24 * 60 * 60 * 1000;
  return endDate.getTime() - leadMs <= today.getTime();
}

/** Aplica o reajuste percentual opcional (arredondado em centavos). Sem
 *  reajuste configurado, mantém o valor atual. */
export function computeRenewalAmount(
  totalValue: number,
  adjustmentPct: number | null | undefined,
): number {
  if (!adjustmentPct) return totalValue;
  return Math.round(totalValue * (1 + adjustmentPct / 100) * 100) / 100;
}
