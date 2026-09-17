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

/**
 * Termos que denunciam remuneração no TEXTO do lançamento.
 *
 * A auditoria do banco mostrou por que a categoria sozinha não basta: das 143
 * despesas vivas, 138 não têm categoria nenhuma e NENHUMA tem
 * `userSpaceRoleId`. Ou seja, os dois identificadores "estruturais" cobrem 4
 * linhas; o resto da folha, se for lançada à mão sem categoria, passaria como
 * custo operacional comum.
 *
 * Enquanto não existe um marcador explícito no schema (ver
 * `docs/classificacao-sensivel-financeiro.md`), o texto é o único sinal
 * restante — e é melhor que nada. Cada termo é comparado como SUBSTRING, sem
 * diferenciar maiúsculas; variantes sem acento entram na lista porque o
 * Postgres não normaliza acento sem a extensão `unaccent`.
 *
 * A lista é usada nos DOIS lados — no filtro SQL e na checagem em memória —
 * de propósito: se divergissem, a lista esconderia a linha e o total a
 * denunciaria pela diferença.
 */
export const SENSITIVE_TERMS = [
  // Categorias oficiais, também como texto (cobre "folha de pagamento"
  // digitada em caixa baixa, com plural ou dentro de uma frase).
  "folha de pagamento",
  "terceiros",
  "distribuição de lucro",
  "distribuicao de lucro",
  // Remuneração lançada à mão.
  "salário",
  "salario",
  "pró-labore",
  "pro-labore",
  "pró labore",
  "pro labore",
  "prolabore",
  "pagar colaborador",
  "pagar terceiro",
  "décimo terceiro",
  "decimo terceiro",
  "rescisão",
  "rescisao",
  "férias",
  "ferias",
  "adiantamento salarial",
  "fgts",
  "inss",
] as const;

export interface SensitiveCheckInput {
  description?: string | null;
  category?: string | null;
  userSpaceRoleId?: string | null;
}

/** Minúsculas + sem acento, para comparar texto digitado à mão. */
function normalizar(texto: string): string {
  return texto
    .toLocaleLowerCase("pt-BR")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}

/**
 * `true` quando o lançamento é remuneração de pessoa.
 *
 * Erra para o lado seguro, de propósito: na dúvida, é sensível. Esconder um
 * custo operacional de um administrador é um aborrecimento; expor o salário
 * de um colega não é.
 */
export function isSensitiveInvoice(invoice: SensitiveCheckInput): boolean {
  // 1. Identificador estrutural — o mais confiável quando existe.
  if (invoice.userSpaceRoleId) return true;

  // 2. Texto da categoria e da descrição, normalizados.
  const alvo = normalizar(
    `${invoice.category ?? ""} ${invoice.description ?? ""}`,
  );
  return SENSITIVE_TERMS.some((termo) => alvo.includes(normalizar(termo)));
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
    // Um `AND` de negações: a linha só passa se NENHUM termo aparecer, nem na
    // categoria nem na descrição. Espelha `isSensitiveInvoice` termo a termo —
    // é a mesma constante nos dois lados, para o total nunca discordar da
    // lista. `mode: "insensitive"` cobre a caixa; as variantes sem acento
    // estão na própria lista, porque o Postgres não normaliza acento sem a
    // extensão `unaccent`.
    AND: SENSITIVE_TERMS.map((termo) => ({
      AND: [
        // `category` é NULÁVEL, e no SQL `NULL LIKE '%x%'` é NULL, não FALSE.
        // Um `NOT` sobre isso devolve NULL e a linha é descartada — foi assim
        // que "Aluguel do escritório" (sem categoria, nada de sensível) sumiu
        // do total num teste de paridade. O `category: null` explícito é o que
        // traz essas linhas de volta.
        {
          OR: [
            { category: null },
            {
              NOT: { category: { contains: termo, mode: "insensitive" } },
            },
          ],
        },
        // `description` é obrigatória no schema, então o `NOT` basta.
        { NOT: { description: { contains: termo, mode: "insensitive" } } },
      ],
    })) as Prisma.InvoiceWhereInput[],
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
