/**
 * Feature-076.3 — SÓ PARA TESTES. Liga o registro contra teste repetido no
 * processo de teste: segredo fictício (baixa entropia, padrão do repositório)
 * e a marca do backfill da versão 1. Sem isso a concessão de teste fica
 * indisponível (falha fechada). Devolve a função que desfaz o que fez.
 *
 * Quem usa também apaga `SaasTrialClaim` do produto antes de apagar o
 * produto (FK `Restrict`).
 */
import type { PrismaClient } from "@prisma/client";

const KEYS = [
  "TRIAL_CLAIM_HMAC_SECRET",
  "TRIAL_CLAIM_HMAC_KEY_VERSION",
  "TRIAL_CLAIM_HMAC_SECRET_PREVIOUS",
] as const;

export const TEST_TRIAL_CLAIM_SECRET = "s".repeat(40);

export async function enableTrialClaimsForTests(
  db: Pick<PrismaClient, "saasTrialClaimBackfill">,
): Promise<() => Promise<void>> {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  process.env.TRIAL_CLAIM_HMAC_SECRET = TEST_TRIAL_CLAIM_SECRET;
  delete process.env.TRIAL_CLAIM_HMAC_KEY_VERSION;
  delete process.env.TRIAL_CLAIM_HMAC_SECRET_PREVIOUS;
  const existing = await db.saasTrialClaimBackfill.findUnique({
    where: { keyVersion: 1 },
  });
  if (!existing) {
    await db.saasTrialClaimBackfill.create({
      data: { keyVersion: 1, candidates: 0 },
    });
  }
  return async () => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    if (!existing) {
      await db.saasTrialClaimBackfill.deleteMany({ where: { keyVersion: 1 } });
    }
  };
}
