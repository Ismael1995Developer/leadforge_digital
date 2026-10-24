/**
 * Monta o snapshot de exportação (PDF/e-mail) de um relatório — servidor.
 *
 * Chama exatamente as mesmas funções de read-model das rotas da tela, com o
 * contexto da SESSÃO (tenant, espaço, admin). Não existe consulta "de
 * exportação" separada: se a tela mostra X, o PDF mostra X.
 */

import { prisma } from "@backend/lib/prisma";
import { getJornada } from "@backend/lib/jornada/repository";
import {
  assertReportAvailable,
  type ReportContext,
  type ReportFilters,
} from "./context";
import { getExecutiveReport } from "./executive-report";
import { getTicketsReport } from "./tickets-report";
import { getTarefasReport } from "./tarefas-report";
import { getProjectsReport } from "./projects-report";
import { getReunioesReport } from "./reunioes-report";
import { summarizeJornada } from "./indicators";
import {
  executiveSnapshot,
  jornadaSnapshot,
  projetosSnapshot,
  reunioesSnapshot,
  SNAPSHOT_TABLE_LIMIT,
  tarefasSnapshot,
  ticketsSnapshot,
  type ReportSnapshot,
  type SnapshotMeta,
} from "./snapshot";
import { normalizeRange } from "./period";
import type { ReportKind } from "./validation";

/** Colaborador só vê a própria Jornada — mesma regra de `/api/painel/jornada`. */
export function effectiveJornadaUserId(
  ctx: ReportContext,
  requested?: string,
): string | undefined {
  return ctx.isAdmin ? requested || undefined : ctx.viewerId;
}

async function filterLabels(
  ctx: ReportContext,
  kind: ReportKind,
  filters: ReportFilters,
): Promise<string[]> {
  const labels: string[] = [];
  const userId =
    kind === "jornada"
      ? effectiveJornadaUserId(ctx, filters.userId)
      : filters.userId;
  const [user, project] = await Promise.all([
    userId
      ? prisma.user.findUnique({
          where: { id: userId },
          select: { name: true },
        })
      : Promise.resolve(null),
    // Nome do projeto só se ele é deste tenant+espaço — id de fora não vaza.
    filters.projectPlanId && kind !== "jornada"
      ? prisma.projectPlan.findFirst({
          where: {
            id: filters.projectPlanId,
            tenantId: ctx.tenantId,
            space: ctx.space.id,
            deletedAt: null,
          },
          select: { name: true },
        })
      : Promise.resolve(null),
  ]);
  if (userId) labels.push(`Colaborador: ${user?.name ?? "—"}`);
  else if (kind === "jornada") labels.push("Equipe inteira");
  if (filters.projectPlanId && kind !== "jornada") {
    labels.push(`Projeto: ${project?.name ?? "não encontrado neste espaço"}`);
  }
  return labels;
}

export async function buildReportSnapshot(
  kind: ReportKind,
  ctx: ReportContext,
  rawFilters: ReportFilters,
): Promise<ReportSnapshot> {
  assertReportAvailable(ctx.space, kind);
  const range = normalizeRange(rawFilters.from, rawFilters.to);
  const filters: ReportFilters = { ...rawFilters, ...range };
  const meta: SnapshotMeta = {
    spaceName: ctx.space.name,
    from: filters.from,
    to: filters.to,
    generatedAt: ctx.now,
    filterLabels: await filterLabels(ctx, kind, filters),
    isAdmin: ctx.isAdmin,
  };
  const page = { page: 1, pageSize: SNAPSHOT_TABLE_LIMIT };

  switch (kind) {
    case "executivo":
      return executiveSnapshot(await getExecutiveReport(ctx, filters), meta);
    case "tickets":
      return ticketsSnapshot(
        await getTicketsReport(ctx, { ...filters, ...page }),
        meta,
      );
    case "tarefas":
      return tarefasSnapshot(
        await getTarefasReport(
          {
            from: filters.from,
            to: filters.to,
            assigneeId: filters.userId,
            projectPlanId: filters.projectPlanId,
            ...page,
          },
          ctx,
        ),
        meta,
      );
    case "projetos":
      return projetosSnapshot(await getProjectsReport(ctx, filters), meta);
    case "reunioes":
      return reunioesSnapshot(
        await getReunioesReport(
          {
            from: filters.from,
            to: filters.to,
            responsavelId: filters.userId,
            projectPlanId: filters.projectPlanId,
            ...page,
          },
          ctx,
        ),
        meta,
      );
    case "jornada": {
      const dto = await getJornada(
        filters.from,
        filters.to,
        effectiveJornadaUserId(ctx, filters.userId),
      );
      return jornadaSnapshot(summarizeJornada(dto), meta);
    }
  }
}

export function reportFileName(kind: ReportKind, filters: ReportFilters) {
  const r = normalizeRange(filters.from, filters.to);
  return `relatorio-${kind}-${r.from}_a_${r.to}.pdf`;
}
