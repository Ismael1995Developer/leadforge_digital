/**
 * Feature-076.2 — backfill do registro contra teste gratuito repetido
 * (`SaasTrialClaim`) a partir das concessões que já existem
 * (`SaasPromotionGrant`). Docs: docs/features/Feature-076-login-social.md, §7.4.
 *
 * Por que é script e não migration: o digest é um HMAC com o segredo do
 * servidor (`TRIAL_CLAIM_HMAC_SECRET`), que não pode ir para o SQL versionado.
 *
 * Regras:
 * - fonte: cada concessão de teste e o(s) TITULAR(ES) do tenant da organização
 *   (`TenantMembership.role = "owner"`, ativo ou não: quem já usou o teste
 *   usou, mesmo que tenha saído depois). Organização sem tenant ou sem titular
 *   fica de fora e é contada;
 * - grava só o HMAC do e-mail canônico, `kind = "email"`. Nada de e-mail,
 *   usuário ou organização na linha;
 * - validade: 24 meses a partir da concessão. Concessão mais antiga que isso
 *   não gera registro (já venceria);
 * - idempotente: `createMany` com `skipDuplicates` (ON CONFLICT DO NOTHING no
 *   `@@unique([productId, kind, digest])`). Rodar de novo não duplica nem
 *   altera nada. Nenhuma concessão é alterada;
 * - o mesmo e-mail em duas organizações do mesmo produto vira UM registro (a
 *   concessão mais antiga).
 *
 * Quando rodar: depois da 076.3 estar no ar (a partir dela toda concessão nova
 * já grava o registro). Rodar antes também é seguro, mas aí precisa rodar de
 * novo depois, para cobrir as concessões do intervalo.
 *
 * Modos:
 *   --report  (padrão, SÓ LEITURA): contagens; nada é gravado.
 *   --apply   grava; exige `--confirm-database=<nome>` igual ao da conexão.
 *   --product-id=<id>  opcional: só as concessões de um produto.
 *
 * Uso:
 *   npx tsx scripts/backfill-trial-claims.ts --report
 *   npx tsx scripts/backfill-trial-claims.ts --apply --confirm-database=leadforge_test
 *
 * A saída tem só contagens: nenhum e-mail nem digest vai para o log.
 */

import { pathToFileURL } from "url";

import type { PrismaClient } from "@prisma/client";

import { prisma } from "@backend/lib/prisma";
import {
  emailTrialClaim,
  trialClaimExpiresAt,
  trialClaimKeyringFromEnv,
  type TrialClaimKeyring,
} from "@backend/lib/saas-signup/trial-claim";

export interface TrialClaimBackfillReport {
  /** Concessões de teste lidas. */
  concessoes: number;
  /** Concessões sem tenant ou sem titular: ficam de fora. */
  semTitular: number;
  /** E-mails de titular sem forma válida para o digest. */
  emailInvalido: number;
  /** Concessões com mais de 24 meses: não geram registro. */
  vencidas: number;
  /** Registros distintos (produto + digest) a existir no fim. */
  candidatos: number;
  /** Candidatos que já estavam gravados antes desta execução. */
  jaExistiam: number;
  /** Gravados nesta execução (0 no modo report). */
  gravados: number;
  /** Registros `email` no banco antes e depois. */
  totalAntes: number;
  totalDepois: number;
}

interface Candidate {
  productId: string;
  keyVersion: number;
  digest: string;
  createdAt: Date;
  expiresAt: Date;
}

const CHUNK = 500;

export async function backfillTrialClaims(
  db: PrismaClient,
  keyring: TrialClaimKeyring,
  opts: { apply: boolean; now?: Date; productId?: string },
): Promise<TrialClaimBackfillReport> {
  const now = opts.now ?? new Date();
  const byProduct = opts.productId ? { productId: opts.productId } : {};
  const grants = await db.saasPromotionGrant.findMany({
    where: byProduct,
    select: {
      productId: true,
      createdAt: true,
      organization: { select: { tenantId: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  const tenantIds = [
    ...new Set(
      grants
        .map((g) => g.organization.tenantId)
        .filter((t): t is string => !!t),
    ),
  ];
  const owners = tenantIds.length
    ? await db.tenantMembership.findMany({
        where: { tenantId: { in: tenantIds }, role: "owner" },
        select: { tenantId: true, user: { select: { email: true } } },
      })
    : [];
  const emailsByTenant = new Map<string, string[]>();
  for (const o of owners) {
    const list = emailsByTenant.get(o.tenantId) ?? [];
    list.push(o.user.email);
    emailsByTenant.set(o.tenantId, list);
  }

  const report: TrialClaimBackfillReport = {
    concessoes: grants.length,
    semTitular: 0,
    emailInvalido: 0,
    vencidas: 0,
    candidatos: 0,
    jaExistiam: 0,
    gravados: 0,
    totalAntes: 0,
    totalDepois: 0,
  };

  // Ordem por data: a primeira concessão de cada e-mail e produto vence.
  const candidates = new Map<string, Candidate>();
  for (const g of grants) {
    const emails = g.organization.tenantId
      ? (emailsByTenant.get(g.organization.tenantId) ?? [])
      : [];
    if (emails.length === 0) {
      report.semTitular++;
      continue;
    }
    const expiresAt = trialClaimExpiresAt(g.createdAt);
    if (expiresAt <= now) {
      report.vencidas++;
      continue;
    }
    for (const email of emails) {
      const claim = emailTrialClaim(keyring, email);
      if (!claim) {
        report.emailInvalido++;
        continue;
      }
      const key = `${g.productId}\n${claim.write.digest}`;
      if (!candidates.has(key)) {
        candidates.set(key, {
          productId: g.productId,
          keyVersion: claim.write.keyVersion,
          digest: claim.write.digest,
          createdAt: g.createdAt,
          expiresAt,
        });
      }
    }
  }
  report.candidatos = candidates.size;

  const rows = [...candidates.values()];
  report.totalAntes = await db.saasTrialClaim.count({
    where: { kind: "email", ...byProduct },
  });

  // Já gravados: confere por produto e digest da versão ATUAL do segredo (a
  // que grava). Linhas de uma versão anterior não contam aqui; a conferência
  // da concessão (076.3) olha as duas versões.
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    report.jaExistiam += await db.saasTrialClaim.count({
      where: {
        kind: "email",
        OR: part.map((r) => ({ productId: r.productId, digest: r.digest })),
      },
    });
  }

  if (opts.apply) {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const res = await db.saasTrialClaim.createMany({
        data: rows.slice(i, i + CHUNK).map((r) => ({
          productId: r.productId,
          kind: "email",
          keyVersion: r.keyVersion,
          digest: r.digest,
          createdAt: r.createdAt,
          expiresAt: r.expiresAt,
        })),
        skipDuplicates: true,
      });
      report.gravados += res.count;
    }
  }

  report.totalDepois = await db.saasTrialClaim.count({
    where: { kind: "email", ...byProduct },
  });
  return report;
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
    `[trial-claims] modo=${apply ? "apply" : "report"} banco=${alvo ?? "<desconhecido>"}`,
  );

  const keyring = trialClaimKeyringFromEnv(process.env);
  if (!keyring) {
    console.error(
      "[trial-claims] ABORTADO: TRIAL_CLAIM_HMAC_SECRET ausente ou inválido (mínimo 32 caracteres).",
    );
    process.exitCode = 1;
    return;
  }

  if (apply) {
    const confirmado = args
      .find((a) => a.startsWith("--confirm-database="))
      ?.slice("--confirm-database=".length)
      .trim();
    if (!confirmado || !alvo || confirmado !== alvo) {
      console.error(
        `[trial-claims] ABORTADO: --apply exige --confirm-database=${alvo ?? "<nome-do-banco>"}.`,
      );
      process.exitCode = 1;
      return;
    }
  }

  const productId = args
    .find((a) => a.startsWith("--product-id="))
    ?.slice("--product-id=".length)
    .trim();
  const r = await backfillTrialClaims(prisma, keyring, {
    apply,
    ...(productId ? { productId } : {}),
  });
  for (const [k, v] of Object.entries(r)) {
    console.log(`[trial-claims] ${k}: ${v}`);
  }
  if (!apply) console.log("[trial-claims] nada gravado (use --apply).");
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  main()
    .catch((e: unknown) => {
      // Só tipo e código: a mensagem do Prisma pode trazer trechos da consulta.
      const err = e as { name?: unknown; code?: unknown };
      console.error(
        `[trial-claims] FALHOU: ${String(err?.name ?? "Error")}${err?.code ? ` (${String(err.code)})` : ""}`,
      );
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
