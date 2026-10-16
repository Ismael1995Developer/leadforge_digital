/**
 * Contrato mínimo de um adapter de provider (PR 5A).
 *
 * Todo método é OPCIONAL: o registry diz, por capability, se é API (o método
 * tem de existir) ou MANUAL (não pode existir — a pendência vai para um
 * operador). Só entram operações que o framework de fato usa; nada de
 * interface gigante.
 *
 * Regras que o adapter obedece:
 *  - nunca recebe tenant nem espaço (o provider não escolhe escopo);
 *  - nunca conhece preço, trial, estado do ciclo ou checkout;
 *  - toda escrita carrega `idempotencyKey` estável (= `ProviderOperation.id`)
 *    para o provider deduplicar quando suportar;
 *  - erros saem como `ProviderError` (mensagem fixa por código, sem payload);
 *  - a URL é montada por `providerFetch` com host FIXO do adapter.
 */

export interface ProviderOpContext {
  /** Estável entre tentativas: é o id da `ProviderOperation`. */
  idempotencyKey: string;
  /** Correlação de log desta tentativa. */
  requestId: string;
}

/**
 * Dados mínimos para criar a conta no provider. É compartilhamento de dado
 * pessoal com terceiro: cada adapter documenta o que de fato usa, e nada
 * disto é registrado em log.
 */
export interface ProvisionProfile {
  clientName: string;
  contactEmail: string | null;
}

export interface ProvisionResult {
  /** Id da conta/projeto no provider (vira `ClientIntegration.externalId`). */
  externalRef: string;
  externalName?: string | null;
}

/** Estado observado no provider (`READ_STATUS`). */
export type ProviderRemoteStatus =
  | "ON"
  | "OFF"
  | "TERMINATED"
  | "ABSENT"
  | "UNKNOWN";

export interface ProviderAdapter {
  /** A credencial/configuração do servidor existe? Nunca expõe o segredo. */
  isConfigured(): boolean;
  provision?(
    profile: ProvisionProfile,
    ctx: ProviderOpContext,
  ): Promise<ProvisionResult>;
  suspend?(externalRef: string, ctx: ProviderOpContext): Promise<void>;
  reactivate?(externalRef: string, ctx: ProviderOpContext): Promise<void>;
  cancel?(externalRef: string, ctx: ProviderOpContext): Promise<void>;
  readStatus?(
    externalRef: string,
    ctx: ProviderOpContext,
  ): Promise<ProviderRemoteStatus>;
}
