/**
 * Estados e municípios do Brasil pro seletor de localização da Prospecção >
 * Google Maps. Os 27 UFs são fixos (constante local — a lista existente em
 * `lib/onboarding/questions.ts` é uma pergunta de rádio com formato
 * "Nome: UF" amarrado ao schema de wizard daquele módulo, não um array
 * reutilizável; extrair um compartilhado tocaria um módulo não relacionado
 * pra economizar 27 linhas, então duplicamos aqui).
 *
 * Municípios vêm da API pública do IBGE (sem chave, sem custo) — buscados só
 * quando o usuário escolhe um estado (nunca a lista nacional inteira, que
 * passa de 5.500 linhas) e cacheados em memória por UF pra não rebuscar ao
 * trocar de estado e voltar.
 */

export interface BrState {
  uf: string;
  name: string;
}

/** Ordenado por nome — é assim que aparece no <select>. */
export const BR_STATES: BrState[] = [
  { uf: "AC", name: "Acre" },
  { uf: "AL", name: "Alagoas" },
  { uf: "AP", name: "Amapá" },
  { uf: "AM", name: "Amazonas" },
  { uf: "BA", name: "Bahia" },
  { uf: "CE", name: "Ceará" },
  { uf: "DF", name: "Distrito Federal" },
  { uf: "ES", name: "Espírito Santo" },
  { uf: "GO", name: "Goiás" },
  { uf: "MA", name: "Maranhão" },
  { uf: "MT", name: "Mato Grosso" },
  { uf: "MS", name: "Mato Grosso do Sul" },
  { uf: "MG", name: "Minas Gerais" },
  { uf: "PA", name: "Pará" },
  { uf: "PB", name: "Paraíba" },
  { uf: "PR", name: "Paraná" },
  { uf: "PE", name: "Pernambuco" },
  { uf: "PI", name: "Piauí" },
  { uf: "RJ", name: "Rio de Janeiro" },
  { uf: "RN", name: "Rio Grande do Norte" },
  { uf: "RS", name: "Rio Grande do Sul" },
  { uf: "RO", name: "Rondônia" },
  { uf: "RR", name: "Roraima" },
  { uf: "SC", name: "Santa Catarina" },
  { uf: "SP", name: "São Paulo" },
  { uf: "SE", name: "Sergipe" },
  { uf: "TO", name: "Tocantins" },
];

/** Fonte única de validação — usada aqui e em scrape/validation.ts. */
export const BR_UF_CODES = BR_STATES.map((s) => s.uf) as [string, ...string[]];

export function isValidUf(value: string): boolean {
  return BR_STATES.some((s) => s.uf === value);
}

export interface Municipio {
  id: number;
  nome: string;
}

const IBGE_TIMEOUT_MS = 8000;

/** Cache em memória por UF — evita rebuscar ao trocar de estado e voltar
 *  pro mesmo dentro da mesma sessão do formulário. */
const municipioCache = new Map<string, Municipio[]>();

export class MunicipiosFetchError extends Error {}

/**
 * Busca os municípios de UM estado (nunca a lista nacional). Timeout de 8s
 * via AbortController — sem isso, uma API do IBGE lenta travaria o campo
 * indefinidamente. Lança MunicipiosFetchError em qualquer falha (rede,
 * timeout, status não-2xx) pro chamador decidir a UI de erro/retry.
 */
export async function fetchMunicipiosByUF(uf: string): Promise<Municipio[]> {
  const cached = municipioCache.get(uf);
  if (cached) return cached;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), IBGE_TIMEOUT_MS);
  try {
    const response = await fetch(
      `https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios`,
      { signal: controller.signal },
    );
    if (!response.ok) {
      throw new MunicipiosFetchError(`IBGE respondeu ${response.status}`);
    }
    const raw = (await response.json()) as { id: number; nome: string }[];
    const municipios = raw
      .map((m) => ({ id: m.id, nome: m.nome }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    municipioCache.set(uf, municipios);
    return municipios;
  } catch (err) {
    if (err instanceof MunicipiosFetchError) throw err;
    throw new MunicipiosFetchError(
      err instanceof Error ? err.message : "Falha ao buscar municípios.",
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
