/**
 * Classificação de lançamentos confidenciais — relatório e backfill seguro.
 *
 * `Invoice.confidential` tem TRÊS estados (`true`/`false`/`null`). Todo
 * lançamento histórico nasce `null` — ninguém revisou. Enquanto está assim, a
 * heurística de texto de `lib/financeiro/sensitive.ts` decide e erra para o
 * lado seguro; este script existe para trocar heurística por decisão.
 *
 * Dois modos, e a diferença entre eles é o ponto do arquivo:
 *
 *   --report   (padrão, SÓ LEITURA) — conta o que já está classificado, o que
 *              dá para classificar sem dúvida e o que precisa de gente.
 *   --apply    grava SOMENTE o inequívoco, e exige
 *              `--confirm-database=<nome>` batendo com o banco da conexão.
 *
 * O que é "inequívoco" (determinístico, reversível, sem interpretação):
 *   - `userSpaceRoleId` preenchido → o lançamento está preso ao cargo de uma
 *     pessoa. É evidência estrutural, não leitura de texto.
 *   - categoria EXATAMENTE igual a uma das três oficiais, gravadas pelo
 *     próprio sistema em `lib/vinculos/repository.ts`.
 *
 * O que NUNCA é gravado automaticamente: casos que só a heurística de TEXTO
 * pega. Marcar "Pagamento mensal — Fulano" como confidencial por causa de uma
 * palavra esconderia custo operacional legítimo do administrador, de forma
 * permanente e silenciosa. Esses saem no relatório, para alguém decidir.
 *
 * O script nunca marca nada como `false`. "Isto é operacional" é afirmação
 * humana; a ausência de indício não é prova.
 *
 * Uso:
 *   npx tsx scripts/classificar-lancamentos-confidenciais.ts --report
 *   npx tsx scripts/classificar-lancamentos-confidenciais.ts --apply --confirm-database=leadforge_test
 */

import { pathToFileURL } from "url";
import { prisma } from "@backend/lib/prisma";
import {
  isSensitiveInvoice,
  PARTNER_PAYOUT_CATEGORY,
} from "@backend/lib/financeiro/sensitive";
import type { ConfidentialReason } from "@prisma/client";

/** Categorias gravadas pelo sistema — casamento exato, sem interpretação. */
const CATEGORIA_PARA_MOTIVO: Record<string, ConfidentialReason> = {
  "Folha de pagamento": "PAYROLL",
  Terceiros: "THIRD_PARTY",
  [PARTNER_PAYOUT_CATEGORY]: "PARTNER_PAYOUT",
};

export interface ClassificacaoRelatorio {
  total: number;
  jaClassificados: number;
  /** Dá para gravar sem dúvida: vínculo ou categoria oficial. */
  deterministicos: number;
  /** Só a heurística de texto pega — precisa de gente. */
  ambiguos: { id: string; description: string; category: string | null }[];
  /** Sem indício nenhum; seguem `null` e a heurística os trata como operacionais. */
  semIndicio: number;
}

/** Levanta o estado atual. Nunca grava. */
export async function levantarClassificacao(
  tenantId?: string,
): Promise<ClassificacaoRelatorio> {
  const rows = await prisma.invoice.findMany({
    where: { deletedAt: null, ...(tenantId ? { tenantId } : {}) },
    select: {
      id: true,
      description: true,
      category: true,
      userSpaceRoleId: true,
      confidential: true,
    },
  });

  const relatorio: ClassificacaoRelatorio = {
    total: rows.length,
    jaClassificados: 0,
    deterministicos: 0,
    ambiguos: [],
    semIndicio: 0,
  };

  for (const r of rows) {
    if (r.confidential !== null) {
      relatorio.jaClassificados++;
      continue;
    }
    if (r.userSpaceRoleId || motivoPorCategoria(r.category)) {
      relatorio.deterministicos++;
      continue;
    }
    // Não revisado, sem marcador estrutural: a heurística é quem decide hoje.
    if (isSensitiveInvoice({ ...r, confidential: null })) {
      relatorio.ambiguos.push({
        id: r.id,
        description: r.description,
        category: r.category,
      });
    } else {
      relatorio.semIndicio++;
    }
  }
  return relatorio;
}

function motivoPorCategoria(
  category: string | null,
): ConfidentialReason | null {
  if (!category) return null;
  return CATEGORIA_PARA_MOTIVO[category.trim()] ?? null;
}

/**
 * Grava SOMENTE o inequívoco. Idempotente: só toca linhas com
 * `confidential = null`, então rodar de novo não sobrescreve decisão humana.
 */
export async function aplicarDeterministico(
  tenantId?: string,
): Promise<{ porVinculo: number; porCategoria: number }> {
  const escopo = {
    deletedAt: null,
    confidential: null,
    ...(tenantId ? { tenantId } : {}),
  };

  const porVinculo = await prisma.invoice.updateMany({
    where: { ...escopo, NOT: { userSpaceRoleId: null } },
    data: { confidential: true, confidentialReason: "PAYROLL" },
  });

  let porCategoria = 0;
  for (const [categoria, motivo] of Object.entries(CATEGORIA_PARA_MOTIVO)) {
    const r = await prisma.invoice.updateMany({
      where: { ...escopo, category: categoria },
      data: { confidential: true, confidentialReason: motivo },
    });
    porCategoria += r.count;
  }
  return { porVinculo: porVinculo.count, porCategoria };
}

function bancoAtual(): string | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  try {
    return new URL(url).pathname.replace(/^\//, "") || null;
  } catch {
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const alvo = bancoAtual();
  console.log(
    `[classificar] modo=${apply ? "apply" : "report"} banco=${alvo ?? "<desconhecido>"}`,
  );

  const relatorio = await levantarClassificacao();
  console.log(`[classificar] lançamentos vivos: ${relatorio.total}`);
  console.log(`[classificar] já classificados: ${relatorio.jaClassificados}`);
  console.log(
    `[classificar] determinísticos (vínculo/categoria oficial): ${relatorio.deterministicos}`,
  );
  console.log(
    `[classificar] AMBÍGUOS — exigem revisão humana: ${relatorio.ambiguos.length}`,
  );
  for (const a of relatorio.ambiguos) {
    // Descrição pode conter nome de pessoa: só sai no relatório local, do
    // operador que já tem acesso ao banco. Nunca em log de aplicação.
    console.log(`   ${a.id}  cat=${a.category ?? "-"}  ${a.description}`);
  }
  console.log(`[classificar] sem indício algum: ${relatorio.semIndicio}`);

  if (!apply) {
    console.log("[classificar] nada gravado (use --apply para o backfill).");
    return;
  }

  const confirmado = args
    .find((a) => a.startsWith("--confirm-database="))
    ?.slice("--confirm-database=".length)
    .trim();
  if (!confirmado || !alvo || confirmado !== alvo) {
    console.error(
      `[classificar] ABORTADO: --apply exige --confirm-database=${alvo ?? "<nome-do-banco>"}.`,
    );
    process.exitCode = 1;
    return;
  }

  const r = await aplicarDeterministico();
  console.log(
    `[classificar] gravados: vínculo=${r.porVinculo} categoria=${r.porCategoria}`,
  );
  console.log(
    `[classificar] os ${relatorio.ambiguos.length} ambíguos NÃO foram tocados.`,
  );
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  main()
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
