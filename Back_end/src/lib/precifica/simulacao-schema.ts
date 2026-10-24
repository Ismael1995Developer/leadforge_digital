/**
 * Schema puro do body da simulação (Fase 3) — separado de simulacao.ts de
 * propósito: aquele arquivo importa ./repository (que puxa spaces/server e
 * @/auth, server-only). Módulos que só precisam validar o payload — como
 * propostas/validation.ts, reutilizado por um componente client — importam
 * daqui direto, sem herdar essa cadeia. simulacao.ts reexporta para manter
 * os demais importadores (simulate() e afins) inalterados.
 */

import { z } from "zod";

const num = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number());

/**
 * Componente informado direto no payload (form ainda sem serviceId salvo).
 * Quando ausente e há serviceId, carrega os componentes já salvos do banco.
 */
const componentInputSchema = z.object({
  kind: z.enum(["HOURS", "UNIT", "RECURRING", "YEARLY"]),
  hours: num.pipe(z.number().nonnegative()).optional(),
  unitPrice: num.pipe(z.number().nonnegative()).optional(),
  quantity: num.pipe(z.number().positive()).optional(),
  technicalAreaId: z.string().optional(),
});

const externalAddonInputSchema = z.object({
  externalAddonId: z.string().min(1),
  saleMode: z.enum(["INCLUDED", "OPTIONAL"]),
  quantity: num.pipe(z.number().positive()).optional(),
});

/** Body da simulação. Pode partir de um serviço (herda defaults) ou manual. */
export const simulationSchema = z.object({
  serviceId: z.string().optional(),
  clientId: z.string().optional(),
  hours: num.pipe(z.number().nonnegative()).optional(),
  technicalAreaId: z.string().optional(),
  complexityId: z.string().optional(),
  slaId: z.string().optional(),
  directCosts: num.pipe(z.number().nonnegative()).optional(),
  thirdPartyCosts: num.pipe(z.number().nonnegative()).optional(),
  discount: num.pipe(z.number().nonnegative()).optional(),
  selectedTier: z.enum(["minimo", "recomendado", "premium"]).optional(),
  requestedDays: num.pipe(z.number().int().nonnegative()).optional(),
  components: z.array(componentInputSchema).optional(),
  externalAddons: z.array(externalAddonInputSchema).optional(),
  traffic: z
    .object({
      modalidade: z.enum(["fixa", "hibrida"]),
      mediaInvestment: num.pipe(z.number().nonnegative()).optional(),
      managementPercent: num.pipe(z.number().min(0).max(1)).optional(),
      mediaCeiling: num.pipe(z.number().nonnegative()).optional(),
      performanceBonus: num.pipe(z.number().nonnegative()).optional(),
    })
    .optional(),
});

export type SimulationInput = z.infer<typeof simulationSchema>;
