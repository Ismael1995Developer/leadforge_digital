/**
 * Entrada das notificações do cliente (Feature-053). Texto puro (marcas de tag
 * removidas) e link só dentro do PRÓPRIO produto: nada de host, esquema,
 * "//" nem parâmetros (que poderiam carregar dado pessoal).
 */

import { z } from "zod";
import { cleanText } from "@backend/lib/saas-help/validation";
import { CLIENT_CATEGORIES, SUBJECT_PATTERN } from "./types";

/** Caminhos válidos de cada produto (sem query, sem fragmento, sem barra dupla). */
const HREF_RULE: Record<string, RegExp> = {
  leadforge_flow: /^\/flow(\/[a-z0-9_-]+)*$/,
  erp_juridico: /^\/painel(\/[a-z0-9_-]+)*$/,
};

const text = (max: number) =>
  z.string().transform(cleanText).pipe(z.string().min(1).max(max));

export function isSafeNotificationHref(
  productKey: string,
  href: string,
): boolean {
  const rule = HREF_RULE[productKey];
  return !!rule && rule.test(href);
}

export const subjectSchema = z.string().regex(SUBJECT_PATTERN);

export const notifyInputSchema = z
  .object({
    organizationId: z.string().min(1).max(40),
    productKey: z.enum(["leadforge_flow", "erp_juridico"]),
    category: z.enum(CLIENT_CATEGORIES),
    critical: z.boolean().default(false),
    priority: z.number().int().min(0).max(1).default(0),
    title: text(120),
    body: text(500),
    href: z.string().max(200).nullable().optional(),
    startsAt: z.date().optional(),
    expiresAt: z.date().nullable().optional(),
    source: z.enum(["system", "broadcast"]).default("system"),
    dedupKey: z.string().min(1).max(200),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.href && !isSafeNotificationHref(v.productKey, v.href)) {
      ctx.addIssue({
        code: "custom",
        message: "link inválido",
        path: ["href"],
      });
    }
    if (v.expiresAt && v.startsAt && v.expiresAt <= v.startsAt) {
      ctx.addIssue({
        code: "custom",
        message: "validade anterior ao início",
        path: ["expiresAt"],
      });
    }
  });

export type NotifyInput = z.input<typeof notifyInputSchema>;
