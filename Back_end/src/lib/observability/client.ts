/**
 * Helpers client-safe da tela de Observabilidade (Fase 7.7) — só construção
 * de URL/query string, nenhum I/O. Sem import server-only (Prisma, `fs`) —
 * pode ser importado de componente `"use client"`, mesmo padrão de
 * `lib/whatsapp/client.ts`/`lib/planejamento-editorial/client.ts` (módulo
 * `client.ts` por feature para interação client-side com a API).
 */

import type { TechnicalLogListFilters } from "./types";

export const PAGE_SIZE = 20;

/**
 * "Hoje" — o dia operacional esperado por QUEM ESTÁ OLHANDO A TELA, não
 * "hoje em UTC". Auditoria (Fase 7.8): este projeto não tem uma convenção
 * central de timezone — `Back_end/src/lib/shared/dates.ts` (`startOfDay`) é local
 * ingênuo, correto hoje só porque o container roda sem `TZ` (default UTC),
 * não porque foi pensado pra isso; `America/Sao_Paulo` só aparece hardcoded
 * em dois lugares bem específicos e de negócio (horário comercial do
 * WhatsApp, hora de envio de lembrete editorial) — nunca pra limite de
 * intervalo de dashboard. Não existe nada central pra reaproveitar aqui.
 *
 * Decisão (documentada, não um fuso fixo): usar os componentes LOCAIS do
 * `Date` do NAVEGADOR — esta função roda client-side (`ObservabilidadeView`
 * é `"use client"`), então o relógio do navegador já é a fonte mais direta
 * do "dia operacional esperado pelo usuário" sem precisar supor/hardcodar
 * `America/Sao_Paulo` (o usuário pode estar viajando, o servidor não sabe
 * onde ele está — o navegador sabe). Antes usava `toISOString().slice(0,10)`
 * (UTC): perto da virada da meia-noite em BRT (21h–23h59 BRT já é
 * 00h–02h59 UTC do dia seguinte), a tela mostrava "amanhã" como "hoje".
 *
 * Limite conhecido e aceito, não resolvido aqui — mudaria a interpretação
 * de `from`/`to` no backend (`repository.ts`/`exportLogs.ts`, que tratam
 * ambos como limite de DIA em UTC, mesma granularidade usada em todo outro
 * filtro de data já existente no projeto — campanhas, financeiro), o que
 * está fora do escopo desta correção (só interpretação/apresentação do
 * intervalo, banco e exportação continuam timestamp UTC de sempre): o
 * intervalo de DADOS retornado ainda pode ficar até ~algumas horas
 * deslocado da meia-noite local exata nas bordas do dia, dependendo do
 * fuso de quem está olhando. O que esta função garante é que a DATA exibida
 * e enviada como "hoje" é a certa — não que o corte de dados é
 * timezone-perfeito.
 */
export function defaultPeriod(): { from: string; to: string } {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const today = `${year}-${month}-${day}`;
  return { from: today, to: today };
}

function appendIfPresent(
  params: URLSearchParams,
  key: string,
  value: string | number | undefined,
): void {
  if (value === undefined || value === null || value === "") return;
  params.set(key, String(value));
}

/** Monta a query string da listagem — só os campos permitidos pela API,
 *  nenhum filtro arbitrário. */
export function buildLogsQuery(filters: TechnicalLogListFilters): string {
  const params = new URLSearchParams();
  appendIfPresent(params, "level", filters.level);
  appendIfPresent(params, "scope", filters.scope);
  appendIfPresent(params, "action", filters.action);
  appendIfPresent(params, "requestId", filters.requestId);
  appendIfPresent(params, "from", filters.from);
  appendIfPresent(params, "to", filters.to);
  appendIfPresent(params, "message", filters.message);
  appendIfPresent(params, "page", filters.page);
  appendIfPresent(params, "pageSize", filters.pageSize);
  return params.toString();
}

export type ExportSource = "file" | "db";

/**
 * Monta a URL de exportação — reaproveita os mesmos filtros da listagem
 * (menos page/pageSize, que não fazem sentido numa exportação). `source:
 * "file"` (JSONL bruto sanitizado, arquivo em disco) só aceita
 * from/to/level/scope; `source: "db"` (visão persistida) também aceita
 * action/requestId/message, igual à listagem.
 */
export function buildExportUrl(
  source: ExportSource,
  filters: Omit<TechnicalLogListFilters, "page" | "pageSize">,
): string {
  const params = new URLSearchParams();
  params.set("source", source);
  appendIfPresent(params, "level", filters.level);
  appendIfPresent(params, "scope", filters.scope);
  appendIfPresent(params, "from", filters.from);
  appendIfPresent(params, "to", filters.to);
  if (source === "db") {
    appendIfPresent(params, "action", filters.action);
    appendIfPresent(params, "requestId", filters.requestId);
    appendIfPresent(params, "message", filters.message);
  }
  return `/api/painel/observabilidade/logs/export?${params.toString()}`;
}

export function computeTotalPages(total: number, pageSize: number): number {
  if (pageSize <= 0) return 1;
  return Math.max(1, Math.ceil(total / pageSize));
}
