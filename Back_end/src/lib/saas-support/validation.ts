/**
 * Entrada do chamado do cliente SaaS (Feature-019.8). O corpo nunca traz a
 * organização, o autor, o ticket nem o espaço: tudo isso vem da sessão.
 */

import { z } from "zod";
import { SUPPORT_CATEGORIES } from "./types";

const CONTROL_ANY = /[\u0000-\u001F]/;
// A descrição aceita quebra de linha; o resto dos controles não.
const CONTROL_BODY = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;

export const supportRequestSchema = z
  .object({
    category: z.enum(SUPPORT_CATEGORIES),
    subject: z
      .string()
      .trim()
      .min(3, "Informe o assunto")
      .max(120)
      .refine((v) => !CONTROL_ANY.test(v), { message: "texto inválido" }),
    description: z
      .string()
      .trim()
      .min(10, "Conte um pouco mais")
      .max(2000)
      .refine((v) => !CONTROL_BODY.test(v), { message: "texto inválido" }),
    /** Gerada no formulário; impede dois pedidos por duplo clique. */
    idempotencyKey: z
      .string()
      .trim()
      .min(8)
      .max(100)
      .regex(/^[A-Za-z0-9_-]+$/),
  })
  .strict();

export type SupportRequestInput = z.infer<typeof supportRequestSchema>;

export const supportRequestIdSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9]{20,32}$/);
