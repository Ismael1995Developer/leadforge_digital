/**
 * Registro das operações do Flow e do que cada uma consome (matriz 6.1 da
 * Feature-017). É a tabela "operação → módulo, tipo e métrica" que as rotas
 * futuras vão consultar para montar o `OperationRequest`, em vez de cada rota
 * decidir por conta própria qual métrica vale.
 *
 * Não concede nada: quem diz se o módulo e o teto existem é o resolvedor. Uma
 * operação cuja métrica não esteja nos limites do módulo é negada
 * (`quota_missing`), nunca liberada.
 */

import type { OperationKind, OperationRequest, TrustedUsage } from "./types";

interface OperationSpec {
  module: string;
  kind: OperationKind;
  metric?: string;
}

export const OPERATIONS = {
  "crm.deal.read": { module: "flow.crm", kind: "read" },
  "crm.deal.export": { module: "flow.crm", kind: "export" },
  "crm.deal.create": {
    module: "flow.crm",
    kind: "create",
    metric: "openDeals",
  },
  // Reabrir negócio volta a consumir `openDeals`.
  "crm.deal.reopen": {
    module: "flow.crm",
    kind: "create",
    metric: "openDeals",
  },
  "crm.deal.update": { module: "flow.crm", kind: "update" },
  "crm.deal.delete": { module: "flow.crm", kind: "delete" },
  // Contato não tem teto próprio na matriz: só exige o módulo e `write`.
  "crm.contact.create": { module: "flow.crm", kind: "create" },
  // Editar exige `operate`; excluir (lógico) vale até em leitura (D42).
  "crm.contact.update": { module: "flow.crm", kind: "update" },
  "crm.contact.delete": { module: "flow.crm", kind: "delete" },
  // Configurar funil e etapas: exige o módulo e `write`; sem teto próprio.
  "crm.pipeline.create": { module: "flow.crm", kind: "create" },
  "crm.pipeline.update": { module: "flow.crm", kind: "update" },
  "crm.pipeline.delete": { module: "flow.crm", kind: "delete" },
  "users.add": { module: "flow.crm", kind: "create", metric: "users" },
  "files.upload": { module: "flow.crm", kind: "create", metric: "storageMb" },
  // Excluir libera espaço e vale até em "só leitura" (D42).
  "files.delete": { module: "flow.crm", kind: "delete" },
  "projects.task.create": { module: "flow.projetos", kind: "create" },
  "projects.task.update": { module: "flow.projetos", kind: "update" },
  "projects.task.delete": { module: "flow.projetos", kind: "delete" },
  "analytics.report.read": { module: "flow.analytics", kind: "read" },
  "analytics.report.export": { module: "flow.analytics", kind: "export" },
  "whatsapp.connect": {
    module: "flow.whatsapp",
    kind: "create",
    metric: "whatsappConnections",
  },
  "whatsapp.message.send": {
    module: "flow.whatsapp",
    kind: "create",
    metric: "messages",
  },
  "automation.run": {
    module: "flow.automacao",
    kind: "create",
    metric: "automations",
  },
  // IA só existe como complemento pré-pago (D16): teto 0 em todo pacote.
  "ai.crm.suggest": { module: "flow.crm", kind: "create", metric: "aiCents" },
} as const satisfies Record<string, OperationSpec>;

export type OperationKey = keyof typeof OPERATIONS;

/** Monta o pedido de uma operação conhecida. `delta` padrão é 1. */
export function requestFor(
  key: OperationKey,
  extras: { delta?: number; usage?: TrustedUsage } = {},
): OperationRequest {
  const spec: OperationSpec = OPERATIONS[key];
  return {
    module: spec.module,
    kind: spec.kind,
    ...(spec.metric !== undefined ? { metric: spec.metric } : {}),
    ...(extras.delta !== undefined ? { delta: extras.delta } : {}),
    ...(extras.usage !== undefined ? { usage: extras.usage } : {}),
  };
}
