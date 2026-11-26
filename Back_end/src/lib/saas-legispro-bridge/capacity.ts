/**
 * Leitura de capacidade do LegisPro. Só números e o nível. Campo desconhecido
 * invalida o pacote: a ponte não guarda o que não pediu. Redis nulo significa
 * que o processo não usa Redis. Teto comprovado nulo significa que o teste
 * de carga ainda não passou.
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

export const legisproCapacitySchema = z
  .object({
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
    database: gaugeSchema.nullable(),
    pool: gaugeSchema.nullable(),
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
  })
  .strict();

export type LegisproCapacity = z.infer<typeof legisproCapacitySchema>;

export function parseLegisproCapacity(input: unknown): LegisproCapacity | null {
  const parsed = legisproCapacitySchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}
