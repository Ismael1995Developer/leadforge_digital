/**
 * Consulta administrativa do catálogo SaaS. Só query de leitura.
 * `pageSize` para em 50. Produto fora das chaves conhecidas é recusado.
 */

import { z } from "zod";

const PRODUCT_KEYS = ["leadforge_flow", "erp_juridico"] as const;

export const organizationListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  q: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().min(1).max(80).optional(),
  ),
  product: z.enum(PRODUCT_KEYS).optional(),
});

/** Id interno. Formato inválido vira 404, sem dizer se a organização existe. */
export const organizationIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{8,40}$/);

export type OrganizationListQuery = z.infer<typeof organizationListQuerySchema>;
