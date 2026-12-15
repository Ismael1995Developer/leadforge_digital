/**
 * Consumo dos provedores do LegisPro lido pela ponte (Feature-068.1). Contrato
 * v1 em `docs/monitoramento-juridico/LEADFORGE-CONTRACT.md` do LegisPro.
 *
 * Só números, datas e códigos fechados. Campo desconhecido ou conta que não
 * fecha invalida o pacote inteiro: melhor "indisponível" do que custo errado.
 *
 * Para não contar em dobro:
 * - o total de chamadas é só o de PLATFORM e já inclui o retroativo;
 * - custo por OAB usa `oabs.activeDistinct`, nunca a soma por escritório;
 * - `calls: null` é "não medido", nunca zero; em PARTIAL é o mínimo conhecido.
 */

import { z } from "zod";

const count = z.number().int().min(0).max(1e9);
const instant = z.iso.datetime();
const dayKey = z.iso.date();
const measurement = z.enum(["MEASURED", "PARTIAL", "UNAVAILABLE"]);
const reasons = z
  .array(
    z.enum([
      "LEGACY_SYNC_NOT_METERED",
      "RUN_ABANDONED",
      "RUN_IN_PROGRESS",
      "NOT_METERED",
      "SHARED_CALLS",
    ]),
  )
  .max(5);

const countsShape = {
  calls: count.nullable(),
  measurement,
  reasons,
  callsByTrigger: z
    .object({ cron: count, manual: count, retro: count })
    .strict()
    .nullable(),
  pages: count,
  items: z
    .object({
      received: count,
      new: count,
      changed: count,
      delivered: count,
      unassigned: count,
      conflict: count,
      invalid: count,
    })
    .strict(),
  runs: z.object({ total: count, failed: count, unmeasured: count }).strict(),
};

type Counts = z.infer<z.ZodObject<typeof countsShape>>;

/** Indisponível não tem número; disponível fecha com a soma por gatilho. */
function countsAreCoherent(c: Counts): boolean {
  if (c.runs.unmeasured > c.runs.total) return false;
  if ((c.measurement === "MEASURED") !== (c.reasons.length === 0)) return false;
  if (c.measurement === "UNAVAILABLE") {
    return c.calls === null && c.callsByTrigger === null;
  }
  const by = c.callsByTrigger;
  return by !== null && c.calls === by.cron + by.manual + by.retro;
}

const INCOHERENT = { message: "medição incoerente" };
const countsSchema = z
  .object(countsShape)
  .strict()
  .refine(countsAreCoherent, INCOHERENT);
const daySchema = z
  .object({ day: dayKey, ...countsShape })
  .strict()
  .refine(countsAreCoherent, INCOHERENT);

const envelopeShape = {
  ok: z.literal(true),
  version: z.literal(1),
  period: z.object({ from: dayKey, to: dayKey }).strict(),
  timeZone: z.literal("America/Sao_Paulo"),
  generatedAt: instant,
};

const providerSchema = z
  .object({
    id: z.enum(["sij", "djen"]),
    paid: z.boolean(),
    enabled: z.boolean(),
    measurement,
    reasons,
    totals: countsSchema.nullable(),
    days: z.array(daySchema).max(92),
    oabs: z
      .object({ activeLinks: count, activeDistinct: count })
      .strict()
      .refine((o) => o.activeDistinct <= o.activeLinks, INCOHERENT)
      .nullable(),
    lastSuccessAt: instant.nullable(),
  })
  .strict()
  .refine(
    (p) =>
      p.totals === null
        ? p.measurement === "UNAVAILABLE" && p.days.length === 0
        : p.measurement === p.totals.measurement &&
          (p.totals.calls ?? 0) ===
            p.days.reduce((sum, d) => sum + (d.calls ?? 0), 0),
    INCOHERENT,
  );

const platformSchema = z
  .object({
    ...envelopeShape,
    scope: z.literal("PLATFORM"),
    providers: z.array(providerSchema).min(1).max(2),
  })
  .strict()
  .refine(
    (u) => new Set(u.providers.map((p) => p.id)).size === u.providers.length,
    INCOHERENT,
  )
  .refine(
    (u) =>
      u.providers.every((p) => daysMatchPeriod(u.period, p.days, p.totals)),
    INCOHERENT,
  );

const deliveriesShape = {
  runs: count,
  failed: count,
  created: count,
  updated: count,
};

const tenantSchema = z
  .object({
    ...envelopeShape,
    scope: z.literal("TENANT"),
    providers: z
      .array(
        z
          .object({
            id: z.literal("sij"),
            paid: z.boolean(),
            calls: z.null(),
            measurement: z.literal("UNAVAILABLE"),
            reasons,
            oabsActive: count,
            deliveries: z
              .object({
                ...deliveriesShape,
                days: z
                  .array(z.object({ day: dayKey, ...deliveriesShape }).strict())
                  .max(92),
              })
              .strict(),
            retro: z
              .object({
                callsAllTime: count,
                includedInPlatformTotal: z.literal(true),
              })
              .strict(),
          })
          .strict(),
      )
      .length(1),
  })
  .strict()
  .refine(
    (u) =>
      u.providers.every((p) =>
        daysMatchPeriod(u.period, p.deliveries.days, {}),
      ),
    INCOHERENT,
  );

/** Um dia por data do período, em ordem, sem buraco nem repetição. */
function daysMatchPeriod(
  period: { from: string; to: string },
  days: readonly { day: string }[],
  totals: unknown,
): boolean {
  if (totals === null) return true;
  const first = Date.parse(period.from);
  const expected = (Date.parse(period.to) - first) / 86_400_000 + 1;
  return (
    days.length === expected &&
    days.every((d, i) => Date.parse(d.day) === first + i * 86_400_000)
  );
}

export type LegisproPlatformUsage = z.infer<typeof platformSchema>;
export type LegisproTenantUsage = z.infer<typeof tenantSchema>;

/** `null` quando o corpo não é exatamente o contrato v1 (nada é usado). */
export function parseLegisproPlatformUsage(
  raw: unknown,
): LegisproPlatformUsage | null {
  return platformSchema.safeParse(raw).data ?? null;
}

/** `null` quando o corpo não é exatamente o contrato v1 (nada é usado). */
export function parseLegisproTenantUsage(
  raw: unknown,
): LegisproTenantUsage | null {
  return tenantSchema.safeParse(raw).data ?? null;
}
