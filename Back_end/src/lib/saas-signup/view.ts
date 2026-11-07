/** O que a tela pode mostrar. Sem cota, preço ou id de organização. */
export interface SignupHome {
  organizationName: string;
  productKey: string;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  /** Só a quantidade; os hashes nunca saem do servidor. */
  backupCodesRemaining: number;
  deferred: boolean;
  endsAt: string | null;
  promotionApplies: boolean;
  services: [];
}
