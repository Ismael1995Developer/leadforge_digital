/**
 * Schemas Zod do módulo Automações.
 */

import { z } from "zod";
import {
  isAllowedN8nWebhookUrl,
  resolveN8nWebhookAllowedDomain,
} from "@backend/lib/social-publications/webhook-url";
import { AUTOMATION_TYPE_VALUES } from "./types";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const automationObject = z.object({
  name: z.string().trim().min(2, "Informe um nome").max(180),
  description: optStr(2000),
  // Categoria fechada: os 5 valores canônicos do formulário + as categorias
  // legadas de outros módulos (lead/post-publish/campaign-*/proposal-*) —
  // nunca remover um valor legado, quebraria a re-edição de automações já
  // cadastradas com essa categoria.
  type: z.preprocess(
    emptyToUndef,
    z.enum(AUTOMATION_TYPE_VALUES as [string, ...string[]]).optional(), // AUTOMATION_TYPE_VALUES nunca é vazio (7+ categorias)
  ),
  // Anti-SSRF: só HTTPS e domínio permitido (N8N_WEBHOOK_ALLOWED_DOMAIN, ou o
  // hostname de N8N_BASE_URL quando aquele não está setado — ver
  // resolveN8nWebhookAllowedDomain) — vale pra TODA automação, não só
  // social_posting (decisão confirmada: mais seguro por padrão).
  webhookUrl: z.preprocess(
    emptyToUndef,
    z
      .string()
      .trim()
      .url("URL inválida")
      .max(500)
      .refine(
        (url) => isAllowedN8nWebhookUrl(url, resolveN8nWebhookAllowedDomain()),
        "Webhook fora do domínio permitido (HTTPS obrigatório, mesmo domínio de N8N_BASE_URL ou de N8N_WEBHOOK_ALLOWED_DOMAIN).",
      )
      .optional(),
  ),
  n8nWorkflowId: optStr(80),
  // Modo de disparo — obrigatoriedade de webhookUrl quando != AGENDADO é
  // validada no repositório (precisa do valor MESCLADO com o registro
  // existente em updates parciais, que o Zod sozinho não enxerga).
  mode: z.preprocess(
    emptyToUndef,
    z.enum(["AGENDADO", "WEBHOOK", "HIBRIDO"]).optional(),
  ),
  active: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
});

export const createAutomationSchema = automationObject;
export const updateAutomationSchema = automationObject.partial();

export type AutomationCreateInput = z.infer<typeof createAutomationSchema>;
export type AutomationUpdateInput = z.infer<typeof updateAutomationSchema>;
