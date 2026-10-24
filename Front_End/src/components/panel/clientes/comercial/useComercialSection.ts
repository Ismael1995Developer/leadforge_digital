"use client";

import { useEffect, useState } from "react";

/**
 * Busca uma seção de `GET /clientes/[id]/comercial?section=...&page=...`
 * (auditoria PR13 §17/§23) — só refaz a request quando `clientId`/`section`/
 * `page` mudam; como cada tab/sub-tab fica montada (escondida via CSS, não
 * desmontada) depois da primeira abertura, alternar entre elas sem trocar
 * de página nunca refaz o fetch (cache local simples, sem lib nova).
 */
export function useComercialSection<T>(
  clientId: string,
  section: string,
  page = 1,
): { data: T | null; loading: boolean; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(
      `/api/painel/clientes/${clientId}/comercial?section=${section}&page=${page}`,
    )
      .then(async (res) => {
        if (!res.ok) throw new Error("Erro ao carregar dados.");
        return res.json();
      })
      .then((json) => {
        if (!cancelled) setData(json);
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Erro ao carregar dados.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, section, page]);

  return { data, loading, error };
}
