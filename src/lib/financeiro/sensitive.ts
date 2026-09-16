/**
 * Quais lançamentos são REMUNERAÇÃO — regras puras.
 *
 * Salário, pagamento de terceiro e distribuição de lucro não podem ser vistos
 * por quem apenas opera o caixa. O problema é reconhecê-los com segurança.
 *
 * A auditoria do banco mostrou por que um marcador só não serve: existem 4
 * lançamentos de "Folha de pagamento" com `userSpaceRoleId` NULO e NENHUM com
 * o vínculo preenchido. Quem confiasse só no vínculo (o caminho "oficial",
 * criado por `lib/vinculos`) não protegeria nada — os salários reais foram
 * lançados à mão, pela tela.
 *
 * Por isso a classificação é uma UNIÃO, e ela erra para o lado seguro: na
 * dúvida, o lançamento é tratado como sensível. Esconder um custo operacional
 * de um administrador é um aborrecimento; expor o salário de um colega não é.
 */

import type { Prisma } from "@prisma/client";

/**
 * Categoria da distribuição de lucro entre sócios. Definida AQUI, na fronteira
 * de segurança, e reexportada por `./stats.ts` para quem já a consumia — assim
 * o nome tem um dono só e o cálculo nunca diverge da proteção.
 */
export const PARTNER_PAYOUT_CATEGORY = "Distribuição de lucro";

/**
 * Categorias que denunciam remuneração. As duas primeiras são gravadas por
 * `lib/vinculos/repository.ts` ao sincronizar vínculos.
 */
export const SENSITIVE_CATEGORIES = [
  "Folha de pagamento",
  "Terceiros",
  PARTNER_PAYOUT_CATEGORY,
] as const;

export interface SensitiveCheckInput {
  category?: string | null;
  userSpaceRoleId?: string | null;
}

/** `true` quando o lançamento é remuneração de pessoa. */
export function isSensitiveInvoice(invoice: SensitiveCheckInput): boolean {
  if (invoice.userSpaceRoleId) return true;
  const categoria = invoice.category?.trim();
  if (!categoria) return false;
  return SENSITIVE_CATEGORIES.some(
    (c) =>
      c.toLocaleLowerCase("pt-BR") === categoria.toLocaleLowerCase("pt-BR"),
  );
}

/**
 * Fragmento de `where` que REMOVE os sensíveis da consulta.
 *
 * Filtrar no banco, e não depois em memória, é o que faz totais e contagens
 * baterem com a lista: somar no servidor e esconder na tela deixaria o
 * administrador deduzir a folha pela diferença — exatamente o que o briefing
 * proíbe.
 */
export function excludeSensitiveWhere(): Prisma.InvoiceWhereInput {
  return {
    userSpaceRoleId: null,
    OR: [
      { category: null },
      { category: { notIn: [...SENSITIVE_CATEGORIES] } },
    ],
  };
}

/**
 * `where` completo conforme a permissão de quem consulta.
 *
 * `canSeeSensitive` vem do guard (`requireFinance`), nunca de parâmetro do
 * navegador. Sem permissão, o filtro entra na consulta; com permissão, nada
 * é acrescentado.
 */
export function applySensitiveScope(
  where: Prisma.InvoiceWhereInput,
  canSeeSensitive: boolean,
): Prisma.InvoiceWhereInput {
  if (canSeeSensitive) return where;
  return { AND: [where, excludeSensitiveWhere()] };
}

/**
 * Rótulo que a tela DEVE mostrar quando o total está parcial. Sem isso, um
 * administrador leria "Total a pagar" acreditando que é tudo, e tomaria
 * decisão em cima de um número que não fecha com o extrato.
 */
export const PARTIAL_TOTAL_LABEL = "sem remuneração de pessoal";
