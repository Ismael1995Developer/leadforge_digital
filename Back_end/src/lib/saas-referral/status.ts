/** Tipos das indicações (Feature-021.6). Módulo PURO: a tela importa daqui. */

export interface FlowReferralDTO {
  code: string;
  referred: number;
  converted: number;
  rewardSeats: number;
  rewardMonths: number;
}

export interface AdminReferralDTO {
  id: string;
  code: string;
  kind: "REFERRAL" | "AFFILIATE";
  label: string;
  commissionBps: number | null;
  active: boolean;
  referred: number;
  converted: number;
  /** Feature-038.1: pagas e em carência / estornadas antes de aprovar / recusadas. */
  eligible: number;
  canceled: number;
  rejected: number;
  /** Acessos ao link nos últimos 30 dias (só contagem). */
  clicks30d: number;
  commissionPayableCents: number;
}
