/**
 * Busca de endereço por CEP (ViaCEP — API pública gratuita).
 * Reutilizável em qualquer formulário do painel (Projetos, Clientes, etc.).
 * Portado do projeto karine.
 */

export interface CepAddress {
  address: string; // logradouro
  neighborhood: string; // bairro
  city: string; // localidade
  state: string; // UF
}

/** Mantém só dígitos do CEP. */
export function cepDigits(cep: string): string {
  return cep.replace(/\D/g, "").slice(0, 8);
}

/** Máscara visual 00000-000. */
export function formatCep(cep: string): string {
  const d = cepDigits(cep);
  if (d.length <= 5) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

/**
 * Resultado da busca (Feature-036): a tela diferencia "não encontrado" de
 * "falha de rede" — no segundo caso a pessoa pode tentar de novo ou preencher
 * à mão; no primeiro, o CEP provavelmente está errado.
 */
export type CepLookup =
  | { status: "ok"; address: CepAddress }
  | { status: "not_found" }
  | { status: "unavailable" };

type FetchFn = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Timeout curto por provedor: o preenchimento manual nunca espera muito. */
export const CEP_TIMEOUT_MS = 3_000;

async function getJson(
  fetchFn: FetchFn,
  url: string,
  timeoutMs: number,
): Promise<{ status: number; body: unknown } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { signal: controller.signal });
    const body = res.ok ? await res.json().catch(() => null) : null;
    return { status: res.status, body };
  } catch {
    return null; // rede, timeout
  } finally {
    clearTimeout(timer);
  }
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * ViaCEP e, se ele falhar, BrasilAPI (nessa ordem). "Não encontrado" só quando
 * um provedor respondeu que o CEP não existe; falha dos dois = indisponível.
 * Não lança e não loga o CEP.
 */
export async function lookupCep(
  cep: string,
  options: { fetchFn?: FetchFn; timeoutMs?: number } = {},
): Promise<CepLookup> {
  const digits = cepDigits(cep);
  if (digits.length !== 8) return { status: "not_found" };
  const fetchFn = options.fetchFn ?? (fetch as unknown as FetchFn);
  const timeoutMs = options.timeoutMs ?? CEP_TIMEOUT_MS;
  let notFound = false;

  const via = await getJson(
    fetchFn,
    `https://viacep.com.br/ws/${digits}/json/`,
    timeoutMs,
  );
  if (via && via.status === 200 && via.body && typeof via.body === "object") {
    const data = via.body as Record<string, unknown>;
    if (data.erro) {
      notFound = true;
    } else {
      return {
        status: "ok",
        address: {
          address: text(data.logradouro),
          neighborhood: text(data.bairro),
          city: text(data.localidade),
          state: text(data.uf),
        },
      };
    }
  }

  const brasil = await getJson(
    fetchFn,
    `https://brasilapi.com.br/api/cep/v1/${digits}`,
    timeoutMs,
  );
  if (brasil && brasil.status === 200 && brasil.body) {
    const data = brasil.body as Record<string, unknown>;
    return {
      status: "ok",
      address: {
        address: text(data.street),
        neighborhood: text(data.neighborhood),
        city: text(data.city),
        state: text(data.state),
      },
    };
  }
  if (brasil && brasil.status === 404) notFound = true;
  return notFound ? { status: "not_found" } : { status: "unavailable" };
}

/**
 * Consulta o CEP (ViaCEP → BrasilAPI). Retorna o endereço ou `null` (CEP
 * incompleto, inexistente ou falha de rede). Não lança. Envelope antigo,
 * mantido para os formulários do painel.
 */
export async function fetchAddressByCep(
  cep: string,
): Promise<CepAddress | null> {
  const result = await lookupCep(cep);
  return result.status === "ok" ? result.address : null;
}
