/**
 * Apoio de teste: força uma violação REAL de gatilho no banco de teste, para
 * provar que o fluxo rejeita (e desfaz) em vez de anunciar sucesso. Nada aqui
 * é mock: o gatilho é um `CONSTRAINT TRIGGER` do Postgres.
 *
 * - `deferred`: falha só no COMMIT (a situação do falso sucesso do Prisma) em
 *   `SaasSubscription` (INSERT/UPDATE) e em `SaasVersionTransition` (INSERT).
 * - `charge_dest`: falha na hora, ao inserir uma cobrança na versão marcada
 *   (reproduz a falha controlada da emissão da renovação).
 * A violação só vale para a organização marcada; o resto da suíte não sente.
 * Só use em banco `_test`/`_ci` (a trava do vitest já garante).
 */

import type { PrismaClient } from "@prisma/client";

export type ForceKind = "deferred" | "charge_dest";

export async function installForceViolation(db: PrismaClient): Promise<void> {
  await uninstallForceViolation(db);
  await db.$executeRawUnsafe(
    `CREATE TABLE f15_force_violation (
       organization_id text NOT NULL,
       kind text NOT NULL,
       version_id text,
       PRIMARY KEY (organization_id, kind)
     )`,
  );
  await db.$executeRawUnsafe(
    `CREATE FUNCTION f15_force_violation_fn() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN
       IF EXISTS (
         SELECT 1 FROM f15_force_violation
         WHERE organization_id = to_jsonb(NEW) ->> 'organizationId'
           AND kind = TG_ARGV[0]
           AND (version_id IS NULL OR version_id = to_jsonb(NEW) ->> 'offerVersionId')
       ) THEN
         RAISE EXCEPTION 'saas_forced_violation_probe' USING ERRCODE = '23514';
       END IF;
       RETURN NULL;
     END $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE CONSTRAINT TRIGGER f15_force_sub AFTER INSERT OR UPDATE ON "SaasSubscription"
     DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION f15_force_violation_fn('deferred')`,
  );
  await db.$executeRawUnsafe(
    `CREATE CONSTRAINT TRIGGER f15_force_transition AFTER INSERT ON "SaasVersionTransition"
     DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION f15_force_violation_fn('deferred')`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER f15_force_charge AFTER INSERT ON "SaasCharge"
     FOR EACH ROW EXECUTE FUNCTION f15_force_violation_fn('charge_dest')`,
  );
}

export async function uninstallForceViolation(db: PrismaClient): Promise<void> {
  await db.$executeRawUnsafe(
    `DROP TRIGGER IF EXISTS f15_force_sub ON "SaasSubscription"`,
  );
  await db.$executeRawUnsafe(
    `DROP TRIGGER IF EXISTS f15_force_transition ON "SaasVersionTransition"`,
  );
  await db.$executeRawUnsafe(
    `DROP TRIGGER IF EXISTS f15_force_charge ON "SaasCharge"`,
  );
  await db.$executeRawUnsafe(
    `DROP FUNCTION IF EXISTS f15_force_violation_fn()`,
  );
  await db.$executeRawUnsafe(`DROP TABLE IF EXISTS f15_force_violation`);
}

export async function forceViolation(
  db: PrismaClient,
  organizationId: string,
  kind: ForceKind,
  versionId: string | null = null,
): Promise<void> {
  await db.$executeRawUnsafe(
    `INSERT INTO f15_force_violation (organization_id, kind, version_id)
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    organizationId,
    kind,
    versionId,
  );
}

export async function releaseViolation(
  db: PrismaClient,
  organizationId: string,
  kind: ForceKind,
): Promise<void> {
  await db.$executeRawUnsafe(
    `DELETE FROM f15_force_violation WHERE organization_id = $1 AND kind = $2`,
    organizationId,
    kind,
  );
}
