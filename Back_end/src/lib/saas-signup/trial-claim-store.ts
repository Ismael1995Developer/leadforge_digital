/**
 * Feature-076.3 — conferência e gravação do registro contra teste gratuito
 * repetido (`SaasTrialClaim`). Docs: docs/features/Feature-076-login-social.md,
 * §7.4 e §7.7.
 *
 * - A "pessoa" é o e-mail canônico da conta MAIS cada identidade Google ou
 *   Microsoft vinculada a ela (`UserIdentity`). Qualquer uma já registrada no
 *   produto basta para dizer que o teste foi usado: trocar de método de acesso
 *   (senha, Google, Microsoft) não dá um teste novo.
 * - FALHA FECHADA: sem segredo válido, ou sem a marca do backfill completo
 *   (`SaasTrialClaimBackfill`) para a versão atual ou a anterior do segredo,
 *   o teste fica INDISPONÍVEL. Login, assinaturas e compra de plano seguem.
 * - Conferir e gravar acontecem na transação da concessão
 *   (`grantInitialPromotion`), sob um lock transacional POR PRODUTO, que
 *   serializa as concessões de teste do produto em todas as instâncias. O
 *   `@@unique` continua como segunda trava.
 * - Rotação entre instâncias: a conferência calcula a versão atual e a
 *   anterior; a gravação grava AS DUAS enquanto a anterior estiver
 *   configurada. Assim uma instância ainda só com a versão antiga enxerga o
 *   registro feito por uma já atualizada, e vice-versa.
 * - Registro vencido (`expiresAt` passou) não conta, mesmo que a limpeza
 *   diária ainda não tenha rodado.
 *
 * Nada aqui vai para log, trilha ou resposta além de contagens e do motivo
 * técnico: nem e-mail, nem digest, nem identidade.
 */

import type { Prisma } from "@prisma/client";

import { logWarn } from "@backend/lib/observability/logger";

import { SignupFlowError } from "./errors";
import {
  emailTrialClaim,
  providerTrialClaim,
  trialClaimExpiresAt,
  trialClaimKeyringFromEnv,
  type TrialClaimLookup,
} from "./trial-claim";

type Tx = Prisma.TransactionClient;
type Env = Record<string, string | undefined>;

export type TrialClaimUnavailableReason = "unconfigured" | "backfill_pending";

export type TrialClaimGate =
  | { mode: "enforce"; claims: readonly TrialClaimLookup[] }
  | { mode: "unavailable"; reason: TrialClaimUnavailableReason }
  /**
   * SÓ TESTES de outras features que chamam a concessão direto: concede sem
   * registro. Código de produção não pode usar (`trial-claim-store.test.ts`
   * confere).
   */
  | { mode: "untracked_for_tests" };

export type TrialDecision = "grant" | "already_used" | "unavailable";

/** Ver `TrialClaimGate`: proibido fora de arquivos de teste. */
export const TRIAL_CLAIMS_UNTRACKED_FOR_TESTS: TrialClaimGate = {
  mode: "untracked_for_tests",
};

/**
 * Texto da recusa no LegisPro: não diz qual chave coincidiu (e-mail ou
 * provedor) nem de qual conta, só o fato. Aparece depois da posse do e-mail
 * confirmada, então não serve para descobrir quem é cliente.
 */
export const LEGISPRO_TRIAL_ALREADY_USED_MESSAGE =
  "O teste grátis do LegisPro já foi usado com este e-mail ou esta conta. Nada foi criado nem cobrado. Você pode assinar um plano para continuar.";

/** Neutra: não diz o motivo técnico (segredo ou backfill). */
export const TRIAL_TEMPORARILY_UNAVAILABLE_MESSAGE =
  "O teste grátis está temporariamente indisponível. Nada foi criado nem cobrado. Tente de novo mais tarde ou assine um plano.";

/** Recusa por teste temporariamente indisponível (a rota marca com `code`). */
export class TrialUnavailableError extends SignupFlowError {
  readonly code = "TRIAL_UNAVAILABLE";

  constructor(message: string = TRIAL_TEMPORARILY_UNAVAILABLE_MESSAGE) {
    super(409, message);
    this.name = "TrialUnavailableError";
  }
}

const warned = new Set<TrialClaimUnavailableReason>();

function warnUnavailable(reason: TrialClaimUnavailableReason): void {
  if (warned.has(reason)) return;
  warned.add(reason);
  // Sem dado pessoal: só o motivo. Não espera o log (fora da transação).
  void logWarn({
    scope: "saas-signup",
    action: "trial_claim_unavailable",
    message:
      reason === "unconfigured"
        ? "TRIAL_CLAIM_HMAC_SECRET ausente ou inválido: teste grátis indisponível."
        : "Backfill do registro contra teste repetido não concluído para a versão do segredo: teste grátis indisponível.",
    metadata: { reason },
  });
}

/**
 * Chaves da pessoa: e-mail canônico da conta e identidades vinculadas.
 * Indisponível sem segredo válido ou sem a marca do backfill. Configurado mas
 * sem nenhuma chave válida: lança (falha fechada).
 */
export async function trialClaimGateForUser(
  db: Pick<Tx, "user" | "saasTrialClaimBackfill">,
  userId: string,
  env: Env = process.env,
): Promise<TrialClaimGate> {
  const keyring = trialClaimKeyringFromEnv(env);
  if (!keyring) {
    warnUnavailable("unconfigured");
    return { mode: "unavailable", reason: "unconfigured" };
  }
  const versions = [keyring.current.version];
  if (keyring.previous) versions.push(keyring.previous.version);
  const marker = await db.saasTrialClaimBackfill.findFirst({
    where: { keyVersion: { in: versions } },
    select: { keyVersion: true },
  });
  if (!marker) {
    warnUnavailable("backfill_pending");
    return { mode: "unavailable", reason: "backfill_pending" };
  }

  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      identities: { select: { issuer: true, subject: true } },
    },
  });
  if (!user) throw new Error("registro do teste: conta inexistente");

  const unique = new Map<string, TrialClaimLookup>();
  const add = (claim: TrialClaimLookup | null) => {
    if (claim) unique.set(`${claim.kind}\n${claim.write.digest}`, claim);
  };
  add(emailTrialClaim(keyring, user.email));
  for (const identity of user.identities) {
    add(providerTrialClaim(keyring, identity.issuer, identity.subject));
  }
  if (unique.size === 0) {
    throw new Error("registro do teste: conta sem chave válida");
  }
  return { mode: "enforce", claims: [...unique.values()] };
}

/** Serializa as concessões de teste de um produto até o fim da transação. */
async function lockProductTrials(tx: Tx, productId: string): Promise<void> {
  const lockKey = `saas-trial-claim:${productId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;
}

/**
 * Pode conceder o teste deste produto a esta pessoa? Toma o lock do produto,
 * que fica até o fim da transação: a gravação que vier depois enxerga o mesmo
 * estado.
 */
export async function trialDecision(
  tx: Tx,
  productId: string,
  gate: TrialClaimGate,
  now: Date,
): Promise<TrialDecision> {
  if (gate.mode === "unavailable") return "unavailable";
  if (gate.mode === "untracked_for_tests") return "grant";
  await lockProductTrials(tx, productId);
  const found = await tx.saasTrialClaim.count({
    where: {
      productId,
      expiresAt: { gt: now },
      OR: gate.claims.flatMap((c) =>
        c.check.map((d) => ({
          kind: c.kind,
          keyVersion: d.keyVersion,
          digest: d.digest,
        })),
      ),
    },
  });
  return found > 0 ? "already_used" : "grant";
}

/**
 * Grava o registro da concessão: todas as chaves da pessoa, na versão atual
 * do segredo e também na anterior enquanto ela estiver configurada (rotação
 * entre instâncias), com validade de 24 meses. Chame DEPOIS de
 * `trialDecision` = "grant" e da criação do `SaasPromotionGrant`, na mesma
 * transação.
 */
export async function recordTrialClaims(
  tx: Tx,
  productId: string,
  gate: TrialClaimGate,
  grantedAt: Date,
): Promise<"recorded" | "untracked_for_tests"> {
  if (gate.mode === "untracked_for_tests") return "untracked_for_tests";
  if (gate.mode !== "enforce") {
    // Nunca deveria chegar: quem chama recusa antes. Falha fechada.
    throw new Error("registro do teste indisponível na gravação");
  }
  await lockProductTrials(tx, productId);
  const rows = gate.claims.flatMap((c) =>
    c.check.map((d) => ({
      kind: c.kind,
      keyVersion: d.keyVersion,
      digest: d.digest,
    })),
  );
  // Linha vencida com a mesma chave (a limpeza diária ainda não passou): sai
  // antes, senão o `@@unique` recusaria o registro novo.
  await tx.saasTrialClaim.deleteMany({
    where: {
      productId,
      expiresAt: { lte: grantedAt },
      OR: rows.map((r) => ({ kind: r.kind, digest: r.digest })),
    },
  });
  const expiresAt = trialClaimExpiresAt(grantedAt);
  await tx.saasTrialClaim.createMany({
    data: rows.map((r) => ({
      productId,
      ...r,
      createdAt: grantedAt,
      expiresAt,
    })),
  });
  return "recorded";
}

/**
 * Feature-076.6 — identidade vinculada DEPOIS da concessão: grava o registro
 * por provedor da nova identidade para cada concessão ainda válida da pessoa,
 * com a data e o vencimento da concessão ORIGINAL (não reinicia os 24 meses).
 * Mesma regra do backfill: por produto vale a primeira concessão; registro já
 * existente da mesma chave fica como está (`skipDuplicates`). Na transação do
 * vínculo, sob o lock do produto.
 */
export async function recordLateIdentityTrialClaims(
  tx: Tx,
  claim: TrialClaimLookup,
  grants: readonly { productId: string; createdAt: Date }[],
  now: Date,
): Promise<number> {
  const firstByProduct = new Map<string, Date>();
  for (const g of grants) {
    const prev = firstByProduct.get(g.productId);
    if (!prev || g.createdAt < prev)
      firstByProduct.set(g.productId, g.createdAt);
  }
  let written = 0;
  for (const [productId, grantedAt] of firstByProduct) {
    const expiresAt = trialClaimExpiresAt(grantedAt);
    if (expiresAt <= now) continue;
    await lockProductTrials(tx, productId);
    await tx.saasTrialClaim.deleteMany({
      where: {
        productId,
        kind: claim.kind,
        expiresAt: { lte: now },
        digest: { in: claim.check.map((d) => d.digest) },
      },
    });
    const res = await tx.saasTrialClaim.createMany({
      data: claim.check.map((d) => ({
        productId,
        kind: claim.kind,
        keyVersion: d.keyVersion,
        digest: d.digest,
        createdAt: grantedAt,
        expiresAt,
      })),
      skipDuplicates: true,
    });
    written += res.count;
  }
  return written;
}

/**
 * Limpeza diária (cron `saas-registro-teste-retencao`): apaga os registros
 * vencidos. Idempotente; devolve só a contagem.
 */
export async function purgeExpiredTrialClaims(
  db: Pick<Tx, "saasTrialClaim">,
  now: Date = new Date(),
): Promise<{ removidos: number }> {
  const { count } = await db.saasTrialClaim.deleteMany({
    where: { expiresAt: { lte: now } },
  });
  return { removidos: count };
}

/** Só para testes: permite ver o aviso de novo. */
export function resetTrialClaimWarningForTests(): void {
  warned.clear();
}
