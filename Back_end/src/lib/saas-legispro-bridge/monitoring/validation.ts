/**
 * Feature-063 — entrada do pedido estruturado do LegisPro (v1) e das ações da
 * equipe. Estrito: campo a mais = 400, nada gravado.
 */
import { z } from "zod";
import { MONITORING_ACTIONS } from "./types";

const requesterSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(200),
  })
  .strict();

/** Corpo de `POST /api/platform/legispro/sij/v1/ativacoes`. */
export const monitoringRequestSchema = z
  .object({
    version: z.literal(1),
    requestId: z.number().int().positive(),
    idempotencyKey: z.string().regex(/^[A-Za-z0-9:_.-]{8,120}$/),
    operation: z.enum(["ACTIVATE", "DEACTIVATE"]),
    reason: z
      .enum(["SUBSCRIPTION_CANCELED", "REFUND", "SIJ_REMOVED"])
      .nullable(),
    oab: z
      .object({
        uf: z.string().regex(/^[A-Z]{2}$/),
        number: z.string().regex(/^[1-9][0-9]{0,6}$/),
        sijStatus: z.enum([
          "NONE",
          "REQUESTED",
          "REGISTERED",
          "ACTIVE",
          "SUSPENDED",
        ]),
      })
      .strict(),
    professionalName: z.string().trim().max(120).nullable(),
    retro: z
      .object({
        kind: z.enum(["FREE", "PAID"]),
        months: z.number().int().min(1).max(12),
        status: z.string().regex(/^[A-Z_]{2,30}$/),
      })
      .strict()
      .nullable(),
    slaDueAt: z.string().datetime(),
    requester: requesterSchema.optional(),
  })
  .strict();
export type MonitoringRequestInput = z.infer<typeof monitoringRequestSchema>;

/** Ação da equipe na Gestão SaaS. */
export const monitoringActionSchema = z
  .object({
    acao: z.enum(MONITORING_ACTIONS),
    confirmacao: z.boolean().optional(),
    codigo: z.string().trim().max(60).optional(),
    serviceOrderId: z.string().trim().min(1).max(40).optional(),
  })
  .strict();
export type MonitoringActionInput = z.infer<typeof monitoringActionSchema>;

export const monitoringListSchema = z
  .object({
    status: z.string().max(30).optional(),
    operacao: z.enum(["ACTIVATE", "DEACTIVATE"]).optional(),
    atrasados: z.enum(["1"]).optional(),
  })
  .strict();
