/**
 * Schemas Zod da base financeira da Jornada (Fase 9.3B).
 *
 * `tenantId`/`space` NUNCA vêm no body validado aqui — mesmo padrão de
 * `usuarios/[id]/horario` (PUT): sempre injetados pela rota a partir do
 * contexto autenticado (`getCurrentTenantId()`/`getActiveSpaceId()`), nunca
 * aceitos do client.
 */

import { z } from "zod";

const centsPerHour = z
  .number()
  .int("Valor precisa ser inteiro, em centavos — sem casas decimais.")
  .positive("Valor precisa ser maior que zero.");

/** null = sem adicional; 10000 = 1x (nenhum adicional real); 15000 = 1,5x;
 *  20000 = 2x. Mínimo 10000 — um "multiplicador" abaixo de 1x não faz
 *  sentido (reduziria o custo da hora extra). */
const overtimeMultiplierBasisPoints = z
  .number()
  .int("Multiplicador precisa ser inteiro, em basis points (15000 = 1,5x).")
  .min(10000, "Multiplicador não pode ser menor que 1x (10000).")
  .max(100000, "Multiplicador implausível (acima de 10x) — confirme o valor.");

export const setLaborCostRateSchema = z.object({
  userId: z.string().min(1, "Colaborador obrigatório."),
  costCentsPerHour: centsPerHour,
  overtimeMultiplierBasisPoints: overtimeMultiplierBasisPoints
    .nullable()
    .optional(),
  effectiveFrom: z.coerce.date(),
});
export type SetLaborCostRateInput = z.infer<typeof setLaborCostRateSchema>;

export const billableRateScopeEnum = z.enum([
  "TASK",
  "PROJECT",
  "CONTRACT",
  "CLIENT",
  "USER_SPACE",
  "SPACE",
]);

/**
 * FK exigida por escopo. `SPACE` é o único sem FK: o escopo já é o par
 * (tenantId, space) da própria linha, então as quatro ficam nulas — é a
 * taxa padrão do espaço inteiro.
 */
const SCOPE_FIELD = {
  TASK: "taskId",
  PROJECT: "projectPlanId",
  CONTRACT: "contractId",
  CLIENT: "clientId",
  USER_SPACE: "userId",
  SPACE: null,
} as const;
const SCOPE_FIELDS = [
  "taskId",
  "projectPlanId",
  "contractId",
  "clientId",
  "userId",
] as const;

/**
 * Exige, no servidor, que EXATAMENTE o campo de escopo correspondente a
 * `scope` esteja preenchido — os outros três precisam vir ausentes. Nunca
 * confia num `scopeId` polimórfico solto: cada escopo tem sua própria FK.
 * Em `SPACE`, os QUATRO precisam vir ausentes: aceitar um `clientId` ali
 * gravaria uma taxa que a resolução jamais encontraria.
 */
export const setBillableRateSchema = z
  .object({
    scope: billableRateScopeEnum,
    taskId: z.string().min(1).optional(),
    projectPlanId: z.string().min(1).optional(),
    contractId: z.string().min(1).optional(),
    clientId: z.string().min(1).optional(),
    userId: z.string().min(1).optional(),
    billableCentsPerHour: centsPerHour,
    effectiveFrom: z.coerce.date(),
  })
  .superRefine((data, ctx) => {
    const requiredField = SCOPE_FIELD[data.scope];
    for (const field of SCOPE_FIELDS) {
      const present = data[field] != null;
      if (field === requiredField && !present) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `Escopo ${data.scope} exige "${field}".`,
        });
      }
      if (field !== requiredField && present) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `Escopo ${data.scope} não aceita "${field}" preenchido.`,
        });
      }
    }
  });
export type SetBillableRateInput = z.infer<typeof setBillableRateSchema>;
