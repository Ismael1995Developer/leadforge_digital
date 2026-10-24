/**
 * Bordas do monitoramento — período e paginação.
 *
 * O período vem da query string, então é aqui que ele deixa de ser texto do
 * navegador e vira `Date` confiável. Janela máxima limitada de propósito: um
 * pedido de 10 anos varreria a trilha inteira e derrubaria o painel.
 */

import { z } from "zod";

/** Teto da janela consultável de uma vez. */
export const MAX_RANGE_DAYS = 366;

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export interface ParsedRange {
  from: Date;
  to: Date;
}

/**
 * Lê `de`/`ate` (YYYY-MM-DD). Sem parâmetros, devolve os últimos 30 dias.
 *
 * As bordas são inclusivas: `ate` vira 23:59:59.999 daquele dia, senão um
 * relatório "de hoje até hoje" não acharia nada.
 */
export function parseRange(
  params: URLSearchParams,
  now: Date = new Date(),
): ParsedRange | { error: string } {
  const deRaw = params.get("de");
  const ateRaw = params.get("ate");

  if (!deRaw && !ateRaw) {
    // A consulta padrão também representa DIAS, não o milissegundo em
    // que o Node montou a request. Fechar em fim do dia a torna consistente
    // com o intervalo explícito e evita excluir um evento recém-gravado cujo
    // `createdAt DEFAULT now()` veio do relógio do PostgreSQL alguns ms à
    // frente do relógio do processo da aplicação.
    const to = new Date(now);
    to.setUTCHours(23, 59, 59, 999);
    const from = new Date(now.getTime() - 29 * 24 * 3600 * 1000);
    from.setUTCHours(0, 0, 0, 0);
    return { from, to };
  }

  const de = dateOnly.safeParse(deRaw ?? "");
  const ate = dateOnly.safeParse(ateRaw ?? "");
  if (!de.success || !ate.success) {
    return { error: "Informe o período como AAAA-MM-DD." };
  }

  const from = new Date(`${de.data}T00:00:00.000Z`);
  const to = new Date(`${ate.data}T23:59:59.999Z`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return { error: "Período inválido." };
  }
  if (to < from) {
    return { error: "A data final não pode ser antes da inicial." };
  }
  const dias = (to.getTime() - from.getTime()) / (24 * 3600 * 1000);
  if (dias > MAX_RANGE_DAYS) {
    return { error: `O período não pode passar de ${MAX_RANGE_DAYS} dias.` };
  }
  return { from, to };
}

export interface ParsedPage {
  page: number;
  pageSize: number;
}

/** Página e tamanho, com teto — o navegador nunca pede "tudo". */
export function parsePage(params: URLSearchParams): ParsedPage {
  const page = Number(params.get("pagina") ?? "1");
  const pageSize = Number(params.get("tamanho") ?? "25");
  return {
    page: Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1,
    pageSize:
      Number.isFinite(pageSize) && pageSize >= 1
        ? Math.min(100, Math.floor(pageSize))
        : 25,
  };
}
