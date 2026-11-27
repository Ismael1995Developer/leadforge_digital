/**
 * Leitura de capacidade do LegisPro. Só números e o nível. Aceita o contrato
 * antigo (v1: database/pool como gauge) e o novo (v2: postgres, application,
 * prismaPool, levelReasons). Campo desconhecido fora desses contratos
 * invalida o pacote. Redis nulo significa que o processo não usa Redis.
 */

import { z } from "zod";

const gaugeSchema = z
  .object({
    active: z.number().nonnegative(),
    max: z.number().positive(),
    ratio: z.number().nonnegative(),
  })
  .strict();

const pointSchema = z
  .object({
    at: z.string().min(1).max(40),
    online: z.number().int().nonnegative(),
  })
  .strict();

const levelReasonSchema = z
  .object({
    metric: z.string().min(1).max(40),
    level: z.enum(["atencao", "critico"]),
    detail: z.string().min(1).max(240),
  })
  .strict();

const appConnectionsSchema = z
  .object({
    open: z.number().int().nonnegative(),
    active: z.number().int().nonnegative(),
    idle: z.number().int().nonnegative(),
    idleInTransaction: z.number().int().nonnegative(),
    waitingLocks: z.number().int().nonnegative(),
    longestIdleInTransactionSeconds: z.number().nonnegative().nullable(),
    longestLockWaitSeconds: z.number().nonnegative().nullable(),
    longestTransactionSeconds: z.number().nonnegative().nullable(),
  })
  .strict();

const prismaPoolSchema = z
  .object({
    limit: z.number().int().positive().nullable(),
    occupancy: z.number().nonnegative().nullable(),
    status: z.enum(["ok", "indisponivel"]),
  })
  .strict();

const collectionSchema = z
  .object({
    database: z.enum(["ok", "falhou"]),
    jobs: z.enum(["ok", "falhou"]),
  })
  .strict();

const baseFields = {
  online: z.number().int().nonnegative(),
  configuredCeiling: z.number().int().positive(),
  validatedCeiling: z.number().int().positive().nullable(),
  occupancy: z.number().nonnegative(),
  available: z.number().nonnegative(),
  level: z.enum(["normal", "atencao", "critico"]),
  memory: z
    .object({
      usedMb: z.number().nonnegative(),
      limitMb: z.number().positive(),
      ratio: z.number().nonnegative(),
    })
    .strict(),
  cpu: z.object({ ratio: z.number().nonnegative() }).strict().nullable(),
  redis: z.null(),
  traffic: z
    .object({
      rps: z.number().nonnegative(),
      errorRatio: z.number().nonnegative(),
      p95Ms: z.number().nonnegative(),
      p99Ms: z.number().nonnegative(),
      samples: z.number().int().nonnegative(),
    })
    .strict()
    .nullable(),
  eventLoopMs: z.number().nonnegative(),
  jobs: z
    .object({
      pending: z.number().int().nonnegative(),
      running: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
    })
    .strict()
    .nullable(),
  history: z
    .object({
      peak24h: z.number().int().nonnegative().nullable(),
      hours: z.array(pointSchema).max(24),
      days7: z.array(pointSchema).max(7),
      days30: z.array(pointSchema).max(30),
    })
    .strict()
    .nullable(),
  checkedAt: z.string().min(1).max(40),
};

/** Contrato anterior: database/pool como gauge; pool null ou com active/max. */
const capacityV1Schema = z
  .object({
    ...baseFields,
    database: gaugeSchema.nullable(),
    pool: gaugeSchema.nullable(),
  })
  .strict();

/** Contrato novo: conexões reais + pool sem ocupação fictícia. */
const capacityV2Schema = z
  .object({
    ...baseFields,
    contractVersion: z.literal(2),
    levelReasons: z.array(levelReasonSchema).max(20),
    database: gaugeSchema.nullable(),
    pool: z.null(),
    postgres: z
      .object({
        open: z.number().int().nonnegative(),
        max: z.number().int().positive(),
        ratio: z.number().nonnegative(),
      })
      .strict()
      .nullable(),
    application: appConnectionsSchema.nullable(),
    prismaPool: prismaPoolSchema,
    trafficStatus: z.enum(["ok", "sem_amostras"]),
    collection: collectionSchema,
  })
  .strict();

export const legisproCapacitySchema = z.union([
  capacityV2Schema,
  capacityV1Schema,
]);

export type LegisproCapacity = z.infer<typeof legisproCapacitySchema>;
export type LegisproCapacityV2 = z.infer<typeof capacityV2Schema>;

export function isCapacityV2(
  capacity: LegisproCapacity,
): capacity is LegisproCapacityV2 {
  return "contractVersion" in capacity && capacity.contractVersion === 2;
}

export function parseLegisproCapacity(input: unknown): LegisproCapacity | null {
  const parsed = legisproCapacitySchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}
