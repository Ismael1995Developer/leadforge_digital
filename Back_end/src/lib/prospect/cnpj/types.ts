/**
 * Contrato desacoplado de enriquecimento por CNPJ (Prospecção — seção 5 do
 * plano). Nenhum provedor pago está conectado nesta entrega — só a
 * interface e um provedor "nulo" que sempre reporta "não configurado", pro
 * resto do código já poder chamar `enrich()` sem lançar quando ninguém
 * plugou um provedor real ainda. Mesmo espírito de `AnalyticsProvider`
 * (`Back_end/src/lib/analytics/types.ts`): interface pequena, erro dedicado, nunca
 * lança erro de rede cru pro chamador.
 */

export interface CnpjEnrichmentResult {
  cnpj: string;
  legalName: string | null;
  tradeName: string | null;
  /** Situação cadastral (ex.: "ATIVA", "BAIXADA") — texto como o provedor
   *  devolve, sem tentar mapear pra um enum próprio nesta fundação. */
  companyStatus: string | null;
  /** CNAE principal, código + descrição juntos como o provedor devolve. */
  cnae: string | null;
  secondaryCnaes: string[];
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
  openedAt: string | null;
}

export class CnpjProviderUnavailableError extends Error {
  constructor(
    message = "Provedor de CNPJ indisponível.",
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = "CnpjProviderUnavailableError";
  }
}

/**
 * Implementado hoje só por `NullCnpjEnrichmentProvider` (sempre "não
 * configurado"). Nenhum serviço pago é conectado por padrão — ver
 * `provider.ts` e `docs/architecture/prospect-ai.md`.
 */
export interface CnpjEnrichmentProvider {
  readonly name: string;
  estaConfigurado(): boolean;
  /** Lança `CnpjProviderUnavailableError` em vez de deixar vazar erro de
   *  rede cru — o chamador decide como degradar (nunca deixa a falta de
   *  enriquecimento por CNPJ derrubar o resto da importação). */
  enrich(cnpj: string): Promise<CnpjEnrichmentResult>;
}
