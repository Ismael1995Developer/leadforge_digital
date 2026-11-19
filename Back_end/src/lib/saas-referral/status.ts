/** Tipos das indicações (Feature-021.6). Módulo PURO: a tela importa daqui. */

export interface CommissionDTO {
  id: string;
  code: string;
  affiliate: string;
  amountCents: number;
  status: "ACCRUED" | "AVAILABLE" | "PAID" | "REVERSED";
  availableAt: string;
  paidAt: string | null;
  paymentNote: string | null;
  reversedAt: string | null;
  /** Estornada depois de paga: recuperar o valor fora do sistema. */
  needsRecovery: boolean;
  /** Feature-047: mensalidade(s) desta comissão ("2" ou "1 a 3"). */
  installmentFrom: number;
  monthsCovered: number;
}

/** Afiliado na aba Afiliação (Feature-047.3): campanha, funil e ganhos. */
export interface AffiliateDTO {
  id: string;
  code: string;
  name: string;
  email: string;
  active: boolean;
  commissionType: "PERCENT" | "FIXED";
  commissionBps: number | null;
  commissionFixedCents: number | null;
  /** null = enquanto for cliente. */
  commissionMonths: number | null;
  campaignLabel: string;
  clicks30d: number;
  /** Cadastros que vieram pelo link. */
  referred: number;
  /** Clientes que pagaram (em carência ou aprovados). */
  paying: number;
  /** Comissões por situação, em centavos (estornadas fora). */
  accruedCents: number;
  availableCents: number;
  paidCents: number;
  createdAt: string;
  /** Feature-047.4: demonstração liberada e válida até (null = sem acesso). */
  demoExpiresAt: string | null;
}

/** Frase do benefício para a tela do cliente (a tela não calcula nada). */
export function describeReward(r: {
  rewardType: "SEATS" | "CREDIT_FIXED" | "CREDIT_PERCENT" | "DISCOUNT";
  rewardAmount: number;
  rewardMonths: number | null;
  validationDays: number;
}): string {
  const brl = (cents: number) =>
    new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: "BRL",
    }).format(cents / 100);
  const pct = (bps: number) => `${(bps / 100).toLocaleString("pt-BR")}%`;
  const benefit =
    r.rewardType === "SEATS"
      ? `${r.rewardAmount} assentos extras${r.rewardMonths ? ` por ${r.rewardMonths} meses` : ""}`
      : r.rewardType === "CREDIT_FIXED"
        ? `${brl(r.rewardAmount)} de crédito no plano`
        : r.rewardType === "CREDIT_PERCENT"
          ? `crédito de ${pct(r.rewardAmount)} do valor pago pela indicada`
          : `desconto de ${pct(r.rewardAmount)} do valor pago pela indicada, em crédito`;
  const wait =
    r.validationDays > 0 ? ` e após ${r.validationDays} dias sem estorno` : "";
  return `Quando uma organização que você indicou fizer o primeiro pagamento${wait}, você ganha ${benefit}.`;
}

export interface FlowReferralDTO {
  code: string;
  referred: number;
  /** Aprovadas (benefício liberado). */
  converted: number;
  /** Pagas e ainda em carência. */
  eligible: number;
  /** Saldo de crédito de indicação (todos os produtos), em centavos. */
  creditBalanceCents: number;
  /** Benefício vigente (Feature-038): tipo, valor, duração e carência. */
  rewardType: "SEATS" | "CREDIT_FIXED" | "CREDIT_PERCENT" | "DISCOUNT";
  /** Assentos, centavos ou pontos-base, conforme o tipo. */
  rewardAmount: number;
  rewardMonths: number | null;
  validationDays: number;
}

export interface AdminReferralDTO {
  id: string;
  code: string;
  kind: "REFERRAL" | "AFFILIATE";
  label: string;
  commissionBps: number | null;
  /** Feature-047: campanha do afiliado. */
  commissionType: "PERCENT" | "FIXED";
  commissionFixedCents: number | null;
  /** null = enquanto for cliente. */
  commissionMonths: number | null;
  /** A campanha em palavras ("10% por 3 mensalidades"). */
  campaignLabel: string;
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
