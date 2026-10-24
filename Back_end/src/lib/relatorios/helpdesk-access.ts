/**
 * Quem pede o relatório de Help Desk e o que pode ver — ponto único usado
 * pela leitura e pela exportação, para as duas nunca divergirem.
 *
 * - Tickets/read (`requireTicketsUser`, na rota): parte operacional.
 * - Financeiro/read: valores. A seção "financeiro" passa por
 *   `requireFinance("read")` (recusa auditada); as demais só perguntam.
 * - Custo e margem: só sensível (owner/Master).
 * Tenant dos Tickets é a constante do módulo; espaço vem do cookie validado.
 */

import {
  canReadFinance,
  canSeeFinanceSensitive,
  requireFinance,
} from "@backend/lib/financeiro/authz";
import { TICKETS_TENANT_ID } from "@backend/lib/tickets/scope";
import {
  assertReportAvailable,
  resolveReportContext,
  type ReportContext,
} from "./context";
import type { HelpdeskAccess } from "./helpdesk-report";
import type { HelpdeskSection } from "./validation";

export async function resolveHelpdeskAccess(
  user: { id: string; role?: string | null },
  secao: HelpdeskSection,
): Promise<{ ctx: ReportContext; access: HelpdeskAccess }> {
  const base = await resolveReportContext(user);
  assertReportAvailable(base.space, "tickets");
  const ctx: ReportContext = { ...base, tenantId: TICKETS_TENANT_ID };

  if (secao === "financeiro") {
    const fa = await requireFinance("read");
    return {
      ctx,
      access: {
        finance: {
          tenantId: TICKETS_TENANT_ID,
          space: ctx.space.id,
          canSeeCost: fa.sensitive,
        },
      },
    };
  }
  if (!(await canReadFinance())) return { ctx, access: { finance: null } };
  return {
    ctx,
    access: {
      finance: {
        tenantId: TICKETS_TENANT_ID,
        space: ctx.space.id,
        canSeeCost: await canSeeFinanceSensitive(),
      },
    },
  };
}
