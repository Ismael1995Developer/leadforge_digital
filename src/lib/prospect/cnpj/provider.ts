/**
 * `NullCnpjEnrichmentProvider` — implementação padrão de
 * `CnpjEnrichmentProvider` enquanto nenhum serviço externo está conectado.
 * `estaConfigurado()` sempre `false`; `enrich()` sempre lança
 * `CnpjProviderUnavailableError`. Nunca hardcoda um provedor pago — quando
 * um for contratado, a implementação real entra aqui (lendo credencial só
 * de env, nunca em código) sem precisar tocar nenhum chamador, porque todos
 * dependem só da interface (`CnpjEnrichmentProvider`).
 */

import {
  CnpjProviderUnavailableError,
  type CnpjEnrichmentProvider,
  type CnpjEnrichmentResult,
} from "./types";

export class NullCnpjEnrichmentProvider implements CnpjEnrichmentProvider {
  readonly name = "none";

  estaConfigurado(): boolean {
    return false;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async enrich(cnpj: string): Promise<CnpjEnrichmentResult> {
    throw new CnpjProviderUnavailableError(
      "Nenhum provedor de CNPJ configurado.",
    );
  }
}

let provider: CnpjEnrichmentProvider = new NullCnpjEnrichmentProvider();

/** Ponto único de acesso — troque a implementação aqui quando um provedor
 *  real for contratado, em vez de espalhar `new XyzCnpjProvider()` pelos
 *  chamadores. */
export function getCnpjEnrichmentProvider(): CnpjEnrichmentProvider {
  return provider;
}

export function __setCnpjEnrichmentProviderForTests(
  p: CnpjEnrichmentProvider,
): void {
  provider = p;
}

export function __resetCnpjEnrichmentProviderForTests(): void {
  provider = new NullCnpjEnrichmentProvider();
}
