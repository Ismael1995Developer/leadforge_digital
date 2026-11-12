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
  commissionPayableCents: number;
}
