/**
 * Filtros da lista do Cofre de Acessos — client-side. A lista do espaço já
 * vem inteira para a tela (dezenas de linhas), então filtrar em memória dá
 * resposta a cada tecla e deixa montar as opções (clientes) a partir do que
 * foi carregado, sem perder as opções ao filtrar.
 *
 * A busca ignora maiúsculas e acentos (`normalizeText`, a mesma do quadro de
 * Tarefas) e varre plataforma, login, titular e cliente — o login nunca é a
 * senha: a senha não vem na lista (só `hasPassword`).
 */

import { normalizeText } from "@backend/lib/tarefas/search";
import type { AccessDTO, AccessStatus } from "./types";

/** Situação na tela: um status, ou "em resolução" (o card Pendentes). */
export type AccessStatusFilter = AccessStatus | "OPEN" | "";

/** Pendente, solicitado ou recebido — mesma conta do card "Pendentes". */
export const OPEN_ACCESS_STATUSES: readonly AccessStatus[] = [
  "PENDING",
  "REQUESTED",
  "RECEIVED",
];

/** Valor do filtro de cliente para "acessos sem cliente vinculado". */
export const NO_CLIENT = "__sem_cliente__";

export interface AccessViewFilters {
  q: string;
  status: AccessStatusFilter;
  /** id do cliente, `NO_CLIENT`, ou "" (todos). */
  clientId: string;
  /** "" (todos), com senha guardada, ou sem senha. */
  password: "" | "with" | "without";
}

export const EMPTY_ACCESS_FILTERS: AccessViewFilters = {
  q: "",
  status: "",
  clientId: "",
  password: "",
};

export function hasActiveAccessFilters(filters: AccessViewFilters): boolean {
  return Boolean(
    filters.q.trim() || filters.status || filters.clientId || filters.password,
  );
}

function matchesStatus(
  status: AccessStatus,
  filter: AccessStatusFilter,
): boolean {
  if (!filter) return true;
  if (filter === "OPEN") return OPEN_ACCESS_STATUSES.includes(status);
  return status === filter;
}

export function accessMatchesFilters(
  access: AccessDTO,
  filters: AccessViewFilters,
): boolean {
  if (!matchesStatus(access.status, filters.status)) return false;

  if (filters.clientId === NO_CLIENT) {
    if (access.clientId) return false;
  } else if (filters.clientId && access.clientId !== filters.clientId) {
    return false;
  }

  if (filters.password === "with" && !access.hasPassword) return false;
  if (filters.password === "without" && access.hasPassword) return false;

  const q = normalizeText(filters.q.trim());
  if (!q) return true;
  return [access.platform, access.identifier, access.holder, access.clientName]
    .filter((v): v is string => Boolean(v))
    .some((v) => normalizeText(v).includes(q));
}

export function filterAccesses(
  accesses: AccessDTO[],
  filters: AccessViewFilters,
): AccessDTO[] {
  return accesses.filter((a) => accessMatchesFilters(a, filters));
}

/** Clientes presentes na lista, por nome — opções do filtro de cliente. */
export function accessClientOptions(
  accesses: AccessDTO[],
): { id: string; name: string }[] {
  const byId = new Map<string, string>();
  for (const a of accesses) {
    if (a.clientId) byId.set(a.clientId, a.clientName || "Cliente sem nome");
  }
  return [...byId.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}
