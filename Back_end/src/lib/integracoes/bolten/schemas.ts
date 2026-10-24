/**
 * Contratos das respostas da API Bolten (Beta), validados com Zod antes de
 * qualquer uso. Fonte: o OpenAPI publicado em
 * https://bolten.gitbook.io/bolten-docs/configuracoes-avancadas/api (lido em
 * 2026-10-06 e de novo em 2026-10-07, sem diferença).
 *
 * Política, a mesma da Postiz (`postiz-provider.ts`): ESTRITO nos campos que
 * a doc marca como obrigatórios e TOLERANTE nos acessórios — opcional pode
 * vir `null`, campo a mais é descartado. Divergência num obrigatório vira
 * `INVALID_RESPONSE`, nunca um objeto pela metade. Os DTOs saem em camelCase,
 * como o resto do sistema.
 */

import { z } from "zod";

/**
 * 8-4-4-4-12 hexadecimal. A doc só diz `format: uuid`; não exigimos versão
 * nem variante RFC para não recusar um id válido da Bolten por detalhe.
 */
export const BOLTEN_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isBoltenId(value: unknown): value is string {
  return typeof value === "string" && BOLTEN_ID_PATTERN.test(value);
}

const boltenId = z.string().regex(BOLTEN_ID_PATTERN);
const optionalText = z
  .string()
  .nullish()
  .transform((value) => value ?? undefined);

export const boltenPaginationSchema = z.object({
  page: z.number().int().min(0),
  limit: z.number().int().min(0),
  total: z.number().int().min(0),
});

export const boltenProjectSchema = z
  .object({
    id: boltenId,
    name: z.string(),
    created_at: optionalText,
  })
  .transform((project) => ({
    id: project.id,
    name: project.name,
    createdAt: project.created_at,
  }));

/** "Módulo" na doc — é daqui que saem os `component_id` de Contacts/Opportunities. */
export const boltenProjectComponentSchema = z
  .object({
    id: boltenId,
    name: z.string(),
    category: z.string(),
    created_at: optionalText,
    updated_at: optionalText,
    discarded_at: optionalText,
  })
  .transform((component) => ({
    id: component.id,
    name: component.name,
    category: component.category,
    createdAt: component.created_at,
    updatedAt: component.updated_at,
    /** Preenchido = módulo removido do projeto. */
    discardedAt: component.discarded_at,
  }));

export function boltenListSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    items: z.array(item),
    pagination: boltenPaginationSchema,
  });
}

export const boltenProjectListSchema = boltenListSchema(boltenProjectSchema);
export const boltenProjectComponentListSchema = boltenListSchema(
  boltenProjectComponentSchema,
);

/**
 * Atributo da estrutura dinâmica de Contacts/Opportunities. O `name` é a
 * CHAVE usada em criação/atualização — e campo com nome desconhecido é
 * ignorado em silêncio pela Bolten. É por isso que o schema é lido antes de
 * qualquer escrita futura.
 */
export const boltenDynamicAttributeSchema = z
  .object({
    id: boltenId,
    name: z.string().min(1),
    content_type: z.string().min(1),
    visibility: z.enum(["hide", "show"]),
    mask: optionalText,
    available_values: z
      .array(z.string())
      .nullish()
      .transform((value) => value ?? undefined),
    example_value: optionalText,
  })
  .transform((attribute) => ({
    id: attribute.id,
    name: attribute.name,
    contentType: attribute.content_type,
    /** `hide`: o atributo não volta nas respostas da API. */
    visibility: attribute.visibility,
    mask: attribute.mask,
    availableValues: attribute.available_values,
    exampleValue: attribute.example_value,
  }));

export const boltenEntitySchemaSchema = z.object({
  attributes: z.array(boltenDynamicAttributeSchema),
});

/**
 * `ApiError` documentado. Só o `code` é usado (classificação e log): a
 * `message` e os `details` podem ecoar o valor enviado na requisição e nunca
 * são registrados.
 */
export const boltenApiErrorSchema = z.object({
  code: z.string(),
  path: z.string(),
  method: z.string(),
  message: z.string(),
  timestamp: z.string(),
  details: z.array(
    z.object({
      path: z.string().optional(),
      message: z.string(),
      value: z.string().optional(),
    }),
  ),
});

/** Código curto e de caracteres seguros — o único pedaço do erro que vai para o log. */
const safeErrorCodeSchema = z.object({
  code: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[\w.:-]+$/),
});

export function readBoltenApiErrorCode(body: unknown): string | undefined {
  const parsed = safeErrorCodeSchema.safeParse(body);
  return parsed.success ? parsed.data.code : undefined;
}

export type BoltenPagination = z.output<typeof boltenPaginationSchema>;
export type BoltenProject = z.output<typeof boltenProjectSchema>;
export type BoltenProjectComponent = z.output<
  typeof boltenProjectComponentSchema
>;
export type BoltenDynamicAttribute = z.output<
  typeof boltenDynamicAttributeSchema
>;
export type BoltenEntitySchema = z.output<typeof boltenEntitySchemaSchema>;
export type BoltenApiError = z.output<typeof boltenApiErrorSchema>;
