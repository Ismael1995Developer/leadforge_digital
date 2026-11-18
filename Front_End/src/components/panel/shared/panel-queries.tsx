"use client";

/**
 * Cache de requisição do painel (Feature-045.3) sobre o `@tanstack/react-query`,
 * que já era dependência. Serve aos dados de referência que várias telas
 * buscavam de novo (equipe em 11 componentes, pipelines em 4): a mesma chave
 * vira UMA requisição compartilhada, reaproveitada por 60 s.
 *
 * O provider fica na casca do painel e recebe o espaço ativo, que entra na
 * chave de toda consulta: a equipe e os pipelines dependem do espaço, e trocar
 * de espaço não reaproveita o dado do outro (nem remonta o painel). Fora do
 * provider (testes de componente, telas fora do painel) os hooks usam um
 * cliente reserva sem cache, então nada vaza entre testes.
 */

import { createContext, useContext, useState } from "react";
import {
  QueryClient,
  QueryClientContext,
  QueryClientProvider,
  useQuery,
  type UseQueryOptions,
} from "@tanstack/react-query";
import type { PipelineDTO } from "@backend/lib/crm/pipelines/types";

const STALE_MS = 60_000;

const PanelSpaceContext = createContext<string>("");

export function PanelQueryProvider({
  space,
  children,
}: {
  space: string;
  children: React.ReactNode;
}) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: STALE_MS,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <PanelSpaceContext.Provider value={space}>
        {children}
      </PanelSpaceContext.Provider>
    </QueryClientProvider>
  );
}

let fallbackClient: QueryClient | null = null;
function getFallbackClient(): QueryClient {
  fallbackClient ??= new QueryClient({
    defaultOptions: { queries: { gcTime: 0, staleTime: 0, retry: false } },
  });
  return fallbackClient;
}

/**
 * `useQuery` que funciona com ou sem o provider do painel; o espaço ativo
 * entra na frente da chave.
 */
function usePanelQuery<T>(options: UseQueryOptions<T, Error, T, string[]>) {
  const client = useContext(QueryClientContext) ?? getFallbackClient();
  const space = useContext(PanelSpaceContext);
  return useQuery(
    { ...options, queryKey: [space, ...options.queryKey] },
    client,
  );
}

/** GET JSON do painel; erro HTTP vira exceção (o React Query trata). */
async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url} respondeu ${res.status}`);
  return (await res.json()) as T;
}

/** Membro da equipe do espaço ativo (`GET /api/painel/equipe`). */
export interface TeamMember {
  id: string;
  name: string;
  kind?: string;
}

export function useEquipe({ enabled = true }: { enabled?: boolean } = {}) {
  const query = usePanelQuery<TeamMember[]>({
    queryKey: ["painel", "equipe"],
    queryFn: ({ signal }) =>
      getJson<{ team?: TeamMember[] }>("/api/painel/equipe", signal).then(
        (j) => j.team ?? [],
      ),
    enabled,
  });
  return { team: query.data ?? EMPTY, loaded: query.isSuccess };
}

/** Pipelines do CRM do espaço ativo (`GET /api/painel/crm/pipelines`). */
export function usePipelines({ enabled = true }: { enabled?: boolean } = {}) {
  const query = usePanelQuery<PipelineDTO[]>({
    queryKey: ["painel", "crm", "pipelines"],
    queryFn: ({ signal }) =>
      getJson<{ pipelines?: PipelineDTO[] }>(
        "/api/painel/crm/pipelines",
        signal,
      ).then((j) => j.pipelines ?? []),
    enabled,
  });
  return { pipelines: query.data ?? EMPTY_PIPELINES, loaded: query.isSuccess };
}

// Referências estáveis para o "ainda sem dados" (evita re-render em cadeia).
const EMPTY: TeamMember[] = [];
const EMPTY_PIPELINES: PipelineDTO[] = [];
