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
 * Consulta o CEP no ViaCEP. Retorna o endereço ou `null` (CEP incompleto,
 * inexistente ou falha de rede). Não lança.
 */
export async function fetchAddressByCep(
  cep: string,
): Promise<CepAddress | null> {
  const digits = cepDigits(cep);
  if (digits.length !== 8) return null;
  try {
    const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.erro) return null;
    return {
      address: data.logradouro ?? "",
      neighborhood: data.bairro ?? "",
      city: data.localidade ?? "",
      state: data.uf ?? "",
    };
  } catch {
    return null;
  }
}
