/** O que a tela pode mostrar. Sem cota, preço ou id de organização. */
export interface SignupHome {
  organizationName: string;
  productKey: string;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  /** Só a quantidade; os hashes nunca saem do servidor. */
  backupCodesRemaining: number;
  deferred: boolean;
  /** A organização já foi criada (com ou sem período de teste). */
  provisioned: boolean;
  /** Fim do teste; nulo quando não há teste (política desligada) ou ainda não criou. */
  endsAt: string | null;
  promotionApplies: boolean;
  /** Feature-074.3: intenção gravada pelo servidor (nulo = legado = compra). */
  intent: "trial" | "purchase" | null;
  services: [];
}
