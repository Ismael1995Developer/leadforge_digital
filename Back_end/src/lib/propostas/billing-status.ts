/**
 * Situação da cobrança inicial de uma proposta, para o painel comercial
 * (FIX.12). Funções puras e client-safe: o estado vem da Invoice existente —
 * a Proposal NÃO ganha status financeiro próprio.
 */

// Só o tipo (apagado na compilação): continua client-safe.
import type { EstadoCobranca } from "@backend/lib/cobranca/gate";

export type InitialChargeState =
  | "NOT_APPLICABLE"
  | "PENDING"
  | "OVERDUE"
  | "PAID"
  | "ERROR"
  | "CANCELLED";

export const INITIAL_CHARGE_LABELS: Record<InitialChargeState, string> = {
  NOT_APPLICABLE: "Não aplicável",
  PENDING: "Pendente",
  OVERDUE: "Vencida",
  PAID: "Paga",
  ERROR: "Erro",
  CANCELLED: "Cancelada",
};

export interface ProposalBillingStatus {
  initialCharge: {
    state: InitialChargeState;
    /** Valor da(s) cobrança(s) inicial(is), em reais. */
    amount: number | null;
    /** Vencimento mais próximo (ISO), quando há cobrança pendente. */
    dueDate: string | null;
  };
  /** Assinatura do contrato, separada da cobrança (null = sem contrato). */
  contractStatus: "DRAFT" | "SENT" | "SIGNED" | "CANCELLED" | null;
}

/** Gravidade para escolher o pior estado entre várias cobranças iniciais. */
const SEVERITY: Record<InitialChargeState, number> = {
  NOT_APPLICABLE: 0,
  PAID: 1,
  CANCELLED: 2,
  PENDING: 3,
  OVERDUE: 4,
  ERROR: 5,
};

/**
 * `estado` é o `estadoCobranca` existente (NAO_GERADA/PENDENTE/EMITIDA/PAGA/
 * CANCELADA/ERRO); "vencida" é PENDING/EMITIDA com vencimento anterior a hoje.
 */
export function initialChargeStateOf(
  estado: EstadoCobranca,
  overdue: boolean,
): InitialChargeState {
  switch (estado) {
    case "NAO_GERADA":
      return "NOT_APPLICABLE";
    case "PAGA":
      return "PAID";
    case "CANCELADA":
      return "CANCELLED";
    case "ERRO":
      return "ERROR";
    default:
      return overdue ? "OVERDUE" : "PENDING";
  }
}

export function worstInitialChargeState(
  states: InitialChargeState[],
): InitialChargeState {
  return states.reduce<InitialChargeState>(
    (worst, s) => (SEVERITY[s] > SEVERITY[worst] ? s : worst),
    "NOT_APPLICABLE",
  );
}
