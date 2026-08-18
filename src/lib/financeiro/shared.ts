/**
 * Módulo neutro do Financeiro — só os símbolos realmente compartilhados
 * entre `repository.ts` (CRUD/materialização) e `stats.ts` (KPIs/relatório),
 * pra nenhum dos dois precisar importar do outro (Fase 5.3 — remove o ciclo
 * `repository.ts → stats.ts → repository.ts` introduzido na Fase 5.2).
 * Não importa nada de nenhum dos dois — é a base da árvore de dependência.
 */

export const TENANT_ID = "leadforge";

export function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
