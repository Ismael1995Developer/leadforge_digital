/**
 * Conector Google Places (Places API New) — busca por texto.
 *
 * Endpoint: POST https://places.googleapis.com/v1/places:searchText
 * A chave vai no header `X-Goog-Api-Key` e os campos desejados em
 * `X-Goog-FieldMask` (obrigatório: sem field mask a API retorna erro).
 *
 * CUSTO — o field mask define o SKU cobrado, então ele é a decisão mais cara
 * deste arquivo. `rating`, `userRatingCount`, `websiteUri` e
 * `nationalPhoneNumber` pertencem ao SKU Enterprise. Justamente esses são os
 * dados que sustentam o score de oportunidade, então valem o custo; mas ficam
 * isolados em CAMPOS_ENTERPRISE para que uma busca de baixo custo possa ser
 * oferecida depois sem reescrever o conector.
 *
 * LIMITE — a API devolve no máximo 60 resultados por consulta (3 páginas de
 * até 20). O conector não tenta contornar isso; quem chama decide se refina o
 * filtro.
 */

import type {
  ConectorEmpresas,
  EmpresaColetada,
  FiltroBusca,
  ResultadoBusca,
} from "../types";

const ENDPOINT = "https://places.googleapis.com/v1/places:searchText";
/** Feature-045.9: tempo-limite de cada busca no Google Places. */
export const GOOGLE_PLACES_TIMEOUT_MS = 15_000;

/** Teto imposto pela própria API. */
export const MAX_RESULTADOS = 60;
/** Máximo aceito por página pela API. */
export const MAX_POR_PAGINA = 20;

/** Campos do SKU Pro — identificação e localização. */
const CAMPOS_BASE = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.addressComponents",
  "places.location",
  "places.primaryType",
  "places.businessStatus",
] as const;

/** Campos do SKU Enterprise — reputação e contato (mais caros). */
const CAMPOS_ENTERPRISE = [
  "places.rating",
  "places.userRatingCount",
  "places.nationalPhoneNumber",
  "places.websiteUri",
  "places.regularOpeningHours",
] as const;

interface PlacesLocation {
  latitude?: number;
  longitude?: number;
}

interface PlacesAddressComponent {
  longText?: string;
  shortText?: string;
  types?: string[];
}

interface PlacesPlace {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  addressComponents?: PlacesAddressComponent[];
  location?: PlacesLocation;
  primaryType?: string;
  businessStatus?: string;
  rating?: number;
  userRatingCount?: number;
  nationalPhoneNumber?: string;
  websiteUri?: string;
  regularOpeningHours?: unknown;
}

interface PlacesResponse {
  places?: PlacesPlace[];
  nextPageToken?: string;
}

/** Extrai um componente de endereço pelo tipo declarado pela API. */
function componente(
  componentes: PlacesAddressComponent[] | undefined,
  tipo: string,
  preferirCurto = false,
): string | null {
  const achado = componentes?.find((c) => c.types?.includes(tipo));
  if (!achado) return null;
  return (preferirCurto ? achado.shortText : achado.longText) ?? null;
}

/**
 * Monta a consulta textual. A Places API não tem parâmetros separados de
 * cidade/segmento — tudo vai no `textQuery`, então a ordem importa para a
 * relevância: o que se procura primeiro, onde depois.
 */
export function montarTextQuery(filtro: FiltroBusca): string {
  const partes = [filtro.keyword, filtro.segment, filtro.category]
    .map((p) => p?.trim())
    .filter((p): p is string => Boolean(p));

  const local = [filtro.city, filtro.state]
    .map((p) => p?.trim())
    .filter((p): p is string => Boolean(p))
    .join(" - ");

  const termo = partes.join(" ");
  if (termo && local) return `${termo} em ${local}`;
  return termo || local;
}

/** Traduz um place da API para o formato do domínio. */
export function mapearPlace(place: PlacesPlace): EmpresaColetada | null {
  // Sem id não há como deduplicar, e sem nome o registro é inútil.
  if (!place.id || !place.displayName?.text) return null;

  return {
    externalId: place.id,
    name: place.displayName.text,
    category: place.primaryType ?? null,
    address: place.formattedAddress ?? null,
    city:
      componente(place.addressComponents, "administrative_area_level_2") ??
      componente(place.addressComponents, "locality"),
    state: componente(
      place.addressComponents,
      "administrative_area_level_1",
      true,
    ),
    zipCode: componente(place.addressComponents, "postal_code"),
    latitude: place.location?.latitude ?? null,
    longitude: place.location?.longitude ?? null,
    phone: place.nationalPhoneNumber ?? null,
    website: place.websiteUri ?? null,
    rating: place.rating ?? null,
    reviewCount: place.userRatingCount ?? null,
    openingHours: place.regularOpeningHours ?? null,
  };
}

/**
 * Aplica os filtros de qualidade que a Places API não oferece nativamente.
 * Feito depois da chamada, não antes — a API não aceita nota/avaliações mínimas
 * como parâmetro de busca.
 */
export function filtrarPorQualidade(
  empresas: EmpresaColetada[],
  filtro: FiltroBusca,
): EmpresaColetada[] {
  return empresas.filter((e) => {
    if (filtro.minRating != null) {
      if (e.rating == null || e.rating < filtro.minRating) return false;
    }
    if (filtro.minReviewCount != null) {
      if (e.reviewCount == null || e.reviewCount < filtro.minReviewCount) {
        return false;
      }
    }
    return true;
  });
}

export interface OpcoesGooglePlaces {
  apiKey?: string;
  /** Injetável para teste — evita rede na suíte. */
  fetchImpl?: typeof fetch;
  /** Código de idioma dos resultados. */
  languageCode?: string;
  /** Região de preferência (afeta ranking e formato de endereço). */
  regionCode?: string;
}

export class GooglePlacesConnector implements ConectorEmpresas {
  readonly id = "GOOGLE_PLACES";
  readonly nome = "Google Places";

  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly languageCode: string;
  private readonly regionCode: string;

  constructor(opcoes: OpcoesGooglePlaces = {}) {
    this.apiKey = opcoes.apiKey ?? process.env.GOOGLE_PLACES_API_KEY ?? "";
    this.fetchImpl = opcoes.fetchImpl ?? fetch;
    this.languageCode = opcoes.languageCode ?? "pt-BR";
    this.regionCode = opcoes.regionCode ?? "BR";
  }

  estaConfigurado(): boolean {
    return this.apiKey.trim().length > 0;
  }

  async buscar(
    filtro: FiltroBusca,
    pagina?: string | null,
  ): Promise<ResultadoBusca> {
    if (!this.estaConfigurado()) {
      throw new Error(
        "GOOGLE_PLACES_API_KEY não configurada — defina a variável de ambiente para usar este conector.",
      );
    }

    const textQuery = montarTextQuery(filtro);
    if (!textQuery) {
      throw new Error(
        "Informe ao menos palavra-chave, segmento, categoria ou cidade.",
      );
    }

    const pageSize = Math.min(filtro.limite ?? MAX_POR_PAGINA, MAX_POR_PAGINA);

    const corpo: Record<string, unknown> = {
      textQuery,
      pageSize,
      languageCode: this.languageCode,
      regionCode: this.regionCode,
    };
    if (pagina) corpo.pageToken = pagina;

    let resposta: Response;
    try {
      resposta = await this.fetchImpl(ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": this.apiKey,
          "X-Goog-FieldMask": [
            ...CAMPOS_BASE,
            ...CAMPOS_ENTERPRISE,
            "nextPageToken",
          ].join(","),
        },
        body: JSON.stringify(corpo),
        // Feature-045.9: sem repetir sozinho (cada chamada é cobrada).
        signal: AbortSignal.timeout(GOOGLE_PLACES_TIMEOUT_MS),
      });
    } catch (err) {
      const nome = err instanceof Error ? err.name : "";
      throw new Error(
        nome === "TimeoutError" || nome === "AbortError"
          ? "O Google Places não respondeu a tempo. Tente a pesquisa de novo em instantes."
          : "Não foi possível falar com o Google Places. Verifique a conexão do servidor.",
      );
    }

    if (!resposta.ok) {
      // Não repassa o corpo bruto: pode conter a chave em mensagens de erro.
      throw new Error(
        `Google Places respondeu ${resposta.status}. Verifique a chave, o faturamento e as APIs habilitadas.`,
      );
    }

    const dados = (await resposta.json()) as PlacesResponse;
    const empresas = (dados.places ?? [])
      .map(mapearPlace)
      .filter((e): e is EmpresaColetada => e !== null);

    return {
      empresas: filtrarPorQualidade(empresas, filtro),
      proximaPagina: dados.nextPageToken ?? null,
      chamadas: 1,
    };
  }
}
