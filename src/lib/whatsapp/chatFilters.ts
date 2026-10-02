/**
 * Estado e lógica pura dos filtros da lista de conversas (ChatList). Extraído
 * dos vários `useState` soltos que existiam no componente para ficar
 * testável sem DOM e reaproveitável entre a variante desktop (painel
 * recolhível) e mobile (bottom sheet).
 */
import type { WaChat } from "./types";

export type PeriodPreset = "todos" | "hoje" | "7d" | "30d";

export interface ChatFilterValues {
  search: string;
  status: string;
  department: string;
  assignee: string;
  tag: string;
  unreadOnly: boolean;
  groupsOnly: boolean;
  period: PeriodPreset;
}

export const DEFAULT_FILTERS: ChatFilterValues = {
  search: "",
  status: "todos",
  department: "todos",
  assignee: "todos",
  tag: "todos",
  unreadOnly: false,
  groupsOnly: false,
  period: "todos",
};

export function hasActiveFilters(f: ChatFilterValues): boolean {
  return countActiveFilters(f) > 0;
}

export function countActiveFilters(f: ChatFilterValues): number {
  let count = 0;
  if (f.status !== "todos") count += 1;
  if (f.department !== "todos") count += 1;
  if (f.assignee !== "todos") count += 1;
  if (f.tag !== "todos") count += 1;
  if (f.unreadOnly) count += 1;
  if (f.groupsOnly) count += 1;
  if (f.period !== "todos") count += 1;
  if (f.search.trim() !== "") count += 1;
  return count;
}

export function periodSince(preset: PeriodPreset): number | undefined {
  if (preset === "todos") return undefined;
  const days = preset === "hoje" ? 1 : preset === "7d" ? 7 : 30;
  return Math.floor(Date.now() / 1000) - days * 24 * 60 * 60;
}

/**
 * Aplica, nas linhas já visíveis da página filtrada, os campos que mudaram
 * na lista "viva" (alimentada por SSE/polling — ver WhatsAppProvider) sem
 * re-buscar nem resortear a página do servidor. Remove uma linha da página
 * se `unreadOnly` estiver ativo e ela deixou de ter não-lidas. Não insere
 * linhas novas — isso fica a cargo de `mergeServerChatsPage` no próximo
 * refetch periódico, para não duplicar a lógica de filtro do servidor no
 * cliente.
 */
export function overlayLiveChats(
  filtered: WaChat[],
  live: WaChat[],
  unreadOnly: boolean,
): WaChat[] {
  const liveById = new Map(live.map((c) => [c.id, c]));
  const result: WaChat[] = [];
  for (const chat of filtered) {
    const fresh = liveById.get(chat.id);
    if (!fresh) {
      result.push(chat);
      continue;
    }
    if (unreadOnly && fresh.unread === 0) continue;
    result.push(fresh);
  }
  return result;
}

/**
 * Funde uma página 1 fresca do servidor com o que já estava carregado
 * (inclui itens trazidos por "Carregar mais"): a página fresca vem primeiro
 * na ordem do servidor; o que já estava carregado e não está nela some do
 * início mas continua disponível no fim — preserva o cursor de paginação.
 */
export function mergeServerChatsPage(
  existing: WaChat[],
  freshPage: WaChat[],
): WaChat[] {
  const freshIds = new Set(freshPage.map((c) => c.id));
  const rest = existing.filter((c) => !freshIds.has(c.id));
  return [...freshPage, ...rest];
}
