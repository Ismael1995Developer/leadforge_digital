/**
 * Feature-076.2/076.3 — backfill do registro contra teste gratuito repetido
 * (`SaasTrialClaim`) a partir das concessões que já existem
 * (`SaasPromotionGrant`). Docs: docs/features/Feature-076-login-social.md,
 * §7.4 e §7.7.
 *
 * Por que é script e não migration: o digest é um HMAC com o segredo do
 * servidor (`TRIAL_CLAIM_HMAC_SECRET`), que não pode ir para o SQL versionado.
 *
 * Regras:
 * - fonte: cada concessão de teste e o(s) TITULAR(ES) do tenant da organização
 *   (`TenantMembership.role = "owner"`, ativo ou não: quem já usou o teste
 *   usou, mesmo que tenha saído depois): o e-mail canônico e cada identidade
 *   vinculada (`UserIdentity`). Organização sem tenant ou sem titular fica de
 *   fora e é contada;
 * - grava só HMAC. Nada de e-mail, usuário ou organização na linha;
 * - validade: 24 meses a partir da concessão. Concessão mais antiga que isso
 *   não gera registro (já venceria);
 * - rotação: um registro já gravado na versão atual OU na anterior do segredo
 *   conta como existente; o que falta é gravado nas duas versões enquanto a
 *   anterior estiver configurada (como a concessão, 076.3);
 * - idempotente: `createMany` com `skipDuplicates`. Rodar de novo não duplica
 *   nem altera nada. Nenhuma concessão é alterada;
 * - a mesma chave em duas organizações do mesmo produto vira UM registro (a
 *   concessão mais antiga);
 * - MARCA (076.3): uma execução `--apply` SEM `--product-id` que termina com
 *   `pendentes = 0` grava `SaasTrialClaimBackfill` para a versão atual do
 *   segredo. Sem a marca da versão atual ou da anterior, NENHUM teste grátis é
 *   concedido (falha fechada).
 *
 * Quando rodar: depois de TODAS as instâncias estarem com a 076.3 (versão
 * antiga ainda concede teste sem registro) e com o segredo configurado. Rode
 * de novo a cada troca de segredo, com a anterior configurada.
 *
 * Modos:
 *   --report  (padrão, SÓ LEITURA): contagens; nada é gravado.
 *   --apply   grava; exige `--confirm-database=<nome>` igual ao da conexão.
 *   --product-id=<id>  opcional: só as concessões de um produto (não grava a
 *                      marca).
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
  providerTrialClaim,
  trialClaimExpiresAt,
  trialClaimKeyringFromEnv,
  type TrialClaimKeyring,
  type TrialClaimKind,
  type TrialClaimLookup,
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
  /** Registros distintos (produto + tipo + chave) a existir no fim. */
  candidatos: number;
  /** Candidatos que já estavam gravados (versão atual ou anterior). */
  jaExistiam: number;
  /** Linhas gravadas nesta execução (0 no modo report; 2 por candidato na rotação). */
  gravados: number;
  /** Candidatos ainda sem registro no fim desta execução. */
  pendentes: number;
  /** Registros no banco (escopo da execução) antes e depois. */
  totalAntes: number;
  totalDepois: number;
  /**
   * Existe a marca do backfill completo para a versão atual ou a anterior do
   * segredo: sem ela, o teste grátis fica indisponível.
   */
  concluido: boolean;
}

interface Candidate {
  productId: string;
  kind: TrialClaimKind;
  /** Versão atual e, na rotação, a anterior: qualquer uma já basta. */
  digests: { keyVersion: number; digest: string }[];
  createdAt: Date;
  expiresAt: Date;
}

const CHUNK = 500;

async function missingOf(
  db: PrismaClient,
  rows: Candidate[],
): Promise<Candidate[]> {
  const missing: Candidate[] = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    const found = await db.saasTrialClaim.findMany({
      where: {
        OR: part.map((r) => ({
          productId: r.productId,
          kind: r.kind,
          digest: { in: r.digests.map((d) => d.digest) },
        })),
      },
      select: { productId: true, kind: true, digest: true },
    });
    const seen = new Set(
      found.map((f) => `${f.productId}\n${f.kind}\n${f.digest}`),
    );
    for (const r of part) {
      const hit = r.digests.some((d) =>
        seen.has(`${r.productId}\n${r.kind}\n${d.digest}`),
      );
      if (!hit) missing.push(r);
    }
  }
  return missing;
}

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
        select: {
          tenantId: true,
          user: {
            select: {
              email: true,
              identities: { select: { issuer: true, subject: true } },
            },
          },
        },
      })
    : [];
  type Owner = (typeof owners)[number]["user"];
  const ownersByTenant = new Map<string, Owner[]>();
  for (const o of owners) {
    const list = ownersByTenant.get(o.tenantId) ?? [];
    list.push(o.user);
    ownersByTenant.set(o.tenantId, list);
  }

  const report: TrialClaimBackfillReport = {
    concessoes: grants.length,
    semTitular: 0,
    emailInvalido: 0,
    vencidas: 0,
    candidatos: 0,
    jaExistiam: 0,
    gravados: 0,
    pendentes: 0,
    totalAntes: 0,
    totalDepois: 0,
    concluido: false,
  };

  // Ordem por data: a primeira concessão de cada chave e produto vence.
  const candidates = new Map<string, Candidate>();
  const addCandidate = (
    productId: string,
    claim: TrialClaimLookup,
    createdAt: Date,
    expiresAt: Date,
  ) => {
    const key = `${productId}\n${claim.kind}\n${claim.write.digest}`;
    if (candidates.has(key)) return;
    candidates.set(key, {
      productId,
      kind: claim.kind,
      digests: claim.check,
      createdAt,
      expiresAt,
    });
  };
  for (const g of grants) {
    const people = g.organization.tenantId
      ? (ownersByTenant.get(g.organization.tenantId) ?? [])
      : [];
    if (people.length === 0) {
      report.semTitular++;
      continue;
    }
    const expiresAt = trialClaimExpiresAt(g.createdAt);
    if (expiresAt <= now) {
      report.vencidas++;
      continue;
    }
    for (const person of people) {
      const claim = emailTrialClaim(keyring, person.email);
      if (claim) addCandidate(g.productId, claim, g.createdAt, expiresAt);
      else report.emailInvalido++;
      for (const identity of person.identities) {
        const p = providerTrialClaim(
          keyring,
          identity.issuer,
          identity.subject,
        );
        if (p) addCandidate(g.productId, p, g.createdAt, expiresAt);
      }
    }
  }
  report.candidatos = candidates.size;

  const rows = [...candidates.values()];
  report.totalAntes = await db.saasTrialClaim.count({ where: byProduct });

  const missing = await missingOf(db, rows);
  report.jaExistiam = rows.length - missing.length;

  if (opts.apply) {
    const data = missing.flatMap((r) =>
      r.digests.map((d) => ({
        productId: r.productId,
        kind: r.kind,
        keyVersion: d.keyVersion,
        digest: d.digest,
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
      })),
    );
    for (let i = 0; i < data.length; i += CHUNK) {
      const res = await db.saasTrialClaim.createMany({
        data: data.slice(i, i + CHUNK),
        skipDuplicates: true,
      });
      report.gravados += res.count;
    }
    report.pendentes = (await missingOf(db, rows)).length;
  } else {
    report.pendentes = missing.length;
  }

  // Marca do backfill completo: só a execução sem filtro de produto, gravando
  // e sem nada pendente. Libera o teste grátis para esta versão do segredo.
  if (opts.apply && !opts.productId && report.pendentes === 0) {
    await db.saasTrialClaimBackfill.upsert({
      where: { keyVersion: keyring.current.version },
      create: {
        keyVersion: keyring.current.version,
        candidates: report.candidatos,
        completedAt: now,
      },
      update: { candidates: report.candidatos, completedAt: now },
    });
  }
  const versions = [keyring.current.version];
  if (keyring.previous) versions.push(keyring.previous.version);
  report.concluido =
    (await db.saasTrialClaimBackfill.count({
      where: { keyVersion: { in: versions } },
    })) > 0;

  report.totalDepois = await db.saasTrialClaim.count({ where: byProduct });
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
  if (!r.concluido) {
    console.log(
      "[trial-claims] teste grátis INDISPONÍVEL até uma execução --apply completa (sem --product-id) terminar com pendentes: 0.",
    );
  }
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
