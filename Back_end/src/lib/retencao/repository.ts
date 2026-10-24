/**
 * Retenção de cards concluídos + aba "Arquivos".
 *
 * runRetention() roda FORA de escopo de requisição (acionado pelo cron/N8N):
 * para cada espaço, acha os cards concluídos há mais de 30 dias, APAGA os
 * cards do banco, salva o relatório (aba Arquivos) e envia por e-mail. As
 * funções de leitura (lista/abrir/excluir) rodam no painel e usam o espaço
 * ativo.
 *
 * DESLIGADA por padrão (contenção do achado C1, 2026-10-06): só apaga com
 * `RETENTION_HARD_DELETE=on`. Desligada, a rotina continua agendada e
 * respondendo 200, mas não lê, não grava, não envia e não apaga nada. Motivo:
 * apagar a tarefa levava junto, em cascata, as horas apontadas nela — que o
 * fechamento de horas (dia 1, 06:00) e os relatórios leem.
 *
 * Mesmo ligada, nunca apaga card que tenha dependente: tarefa com horas,
 * sessão de cronômetro, follow-up comercial ou taxa faturável; projeto com
 * documento. Apagamento e relatório vão numa transação só, e o e-mail sai
 * depois dela — nada fica pela metade.
 *
 * "Concluído há 30 dias" usa `updatedAt` como aproximação da data de conclusão
 * (não-destrutivo: um card editado recentemente NÃO é removido).
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { getEmailConfig, sendEmail } from "@backend/lib/email";
import { getSpace, SPACE_IDS } from "@backend/lib/spaces/config";
import type { SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { DONE_STAGE_IDS } from "@backend/lib/projetos/config";
import {
  renderRetentionHtml,
  renderRetentionText,
  retentionSubject,
  retentionTitle,
  type ArchivedItem,
  type RetentionReportMeta,
} from "./report";

const TENANT_ID = "leadforge";
export const RETENTION_DAYS = 30;

export interface ArchivedReportDTO {
  id: string;
  space: string;
  title: string;
  kind: string;
  itemCount: number;
  cutoff: string | null;
  summary: string | null;
  createdAt: string;
  automatic: boolean;
}

export interface RetentionSpaceResult {
  space: SpaceId;
  archived: number;
  reportId: string | null;
}

/** Liga a retenção destrutiva. Só o valor exato "on" (como `INTERNAL_SCHEDULER`). */
export function retentionHardDeleteEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.RETENTION_HARD_DELETE === "on";
}

/**
 * Tarefa apagável: concluída antes do corte e SEM dependente — nada que o
 * apagamento levaria junto em cascata (horas apontadas, sessão de cronômetro,
 * follow-up comercial) nem que o banco recusaria (taxa faturável, `Restrict`).
 * O mesmo filtro serve à leitura e ao apagamento.
 */
function expiredTaskWhere(space: SpaceId, cutoff: Date): Prisma.TaskWhereInput {
  return {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
    status: { in: getSpace(space).board.doneStatuses },
    updatedAt: { lt: cutoff },
    timeEntries: { none: {} },
    activeSession: { is: null },
    followUp: { is: null },
    billableRates: { none: {} },
  };
}

/** Projeto apagável: concluído antes do corte e sem anexo/documento. */
function expiredProjectWhere(
  space: SpaceId,
  cutoff: Date,
): Prisma.ProjectWhereInput {
  return {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
    stage: { in: DONE_STAGE_IDS },
    updatedAt: { lt: cutoff },
    documents: { none: {} },
  };
}

/** Coleta os cards apagáveis de um espaço (Tarefas ou Projetos). Devolve os
 *  itens (p/ relatório) e os ids. */
async function collectExpired(
  db: Prisma.TransactionClient,
  space: SpaceId,
  cutoff: Date,
): Promise<{
  items: ArchivedItem[];
  taskIds: string[];
  projectIds: string[];
  kindLabel: string;
}> {
  // Ultratech usa Projetos (model Project); demais usam Tarefas (Task).
  if (space === "solar") {
    const rows = await db.project.findMany({
      where: expiredProjectWhere(space, cutoff),
      select: {
        id: true,
        title: true,
        code: true,
        concessionaria: true,
        uf: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: "asc" },
    });
    return {
      kindLabel: "projetos",
      projectIds: rows.map((r) => r.id),
      taskIds: [],
      items: rows.map((r) => ({
        label: r.code ? `${r.code} — ${r.title}` : r.title,
        sub: [r.concessionaria, r.uf].filter(Boolean).join(" / ") || undefined,
        date: r.updatedAt.toISOString(),
      })),
    };
  }

  const rows = await db.task.findMany({
    where: expiredTaskWhere(space, cutoff),
    select: {
      id: true,
      title: true,
      updatedAt: true,
      client: { select: { companyName: true } },
    },
    orderBy: { updatedAt: "asc" },
  });
  return {
    kindLabel: "tarefas",
    taskIds: rows.map((r) => r.id),
    projectIds: [],
    items: rows.map((r) => ({
      label: r.title,
      sub: r.client?.companyName ?? undefined,
      date: r.updatedAt.toISOString(),
    })),
  };
}

/** Executa a retenção em um espaço. Não faz nada se não houver itens. */
async function runForSpace(
  space: SpaceId,
  now: Date,
): Promise<RetentionSpaceResult> {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000);

  // Leitura, apagamento e relatório numa transação só: falhou qualquer passo,
  // nada é apagado e nenhum relatório fica gravado.
  const archived = await prisma.$transaction(
    async (tx) => {
      const { items, taskIds, projectIds, kindLabel } = await collectExpired(
        tx,
        space,
        cutoff,
      );
      if (items.length === 0) return null;

      // Apaga com o MESMO filtro da leitura. Se algo mudou no meio (tarefa
      // reaberta, hora apontada, taxa criada), a contagem não bate e tudo é
      // desfeito: o relatório nunca lista o que não saiu do banco.
      const deleted =
        (taskIds.length
          ? (
              await tx.task.deleteMany({
                where: {
                  id: { in: taskIds },
                  ...expiredTaskWhere(space, cutoff),
                },
              })
            ).count
          : 0) +
        (projectIds.length
          ? (
              await tx.project.deleteMany({
                where: {
                  id: { in: projectIds },
                  ...expiredProjectWhere(space, cutoff),
                },
              })
            ).count
          : 0);
      if (deleted !== items.length) {
        throw new Error(
          `Retenção de "${space}": ${items.length} card(s) lidos, ${deleted} apagáveis — algo mudou durante a execução. Nada foi apagado.`,
        );
      }

      const meta: RetentionReportMeta = {
        spaceName: getSpace(space).name,
        itemKindLabel: kindLabel,
        cutoffISO: cutoff.toISOString(),
        generatedISO: now.toISOString(),
      };
      const html = renderRetentionHtml(items, meta);
      const summary = `${items.length} ${kindLabel} concluídas antes de ${cutoff.toLocaleDateString(
        "pt-BR",
      )}.`;
      const report = await tx.archivedReport.create({
        data: {
          tenantId: TENANT_ID,
          space,
          title: retentionTitle(meta),
          kind: "retention",
          itemCount: items.length,
          cutoff,
          summary,
          html,
        },
        select: { id: true },
      });
      return { reportId: report.id, items, meta, html };
    },
    { timeout: 30_000 },
  );
  if (!archived) return { space, archived: 0, reportId: null };

  // E-mail (best-effort) só depois do commit: nunca anuncia um arquivamento
  // que foi desfeito.
  try {
    const to = getEmailConfig().from.address;
    if (to) {
      await sendEmail({
        to,
        subject: retentionSubject(archived.meta, archived.items.length),
        html: archived.html,
        text: renderRetentionText(archived.items, archived.meta),
        senderProfile: "UPDATES",
      });
    }
  } catch {
    /* segue mesmo sem e-mail */
  }

  return {
    space,
    archived: archived.items.length,
    reportId: archived.reportId,
  };
}

/**
 * Roda a retenção em todos os espaços. Acionado pelo cron/N8N. Desligada
 * (padrão — ver `retentionHardDeleteEnabled`), devolve `enabled: false` sem
 * tocar no banco.
 */
export async function runRetention(
  opts: { now?: Date; env?: Record<string, string | undefined> } = {},
): Promise<{
  enabled: boolean;
  results: RetentionSpaceResult[];
  totalArchived: number;
}> {
  if (!retentionHardDeleteEnabled(opts.env)) {
    return { enabled: false, results: [], totalArchived: 0 };
  }
  const now = opts.now ?? new Date();
  const results: RetentionSpaceResult[] = [];
  for (const space of SPACE_IDS) {
    results.push(await runForSpace(space, now));
  }
  return {
    enabled: true,
    results,
    totalArchived: results.reduce((s, r) => s + r.archived, 0),
  };
}

// -------- Aba "Arquivos" (leitura no painel) --------

function toDTO(r: {
  id: string;
  space: string;
  title: string;
  kind: string;
  itemCount: number;
  cutoff: Date | null;
  summary: string | null;
  createdById: string | null;
  createdAt: Date;
}): ArchivedReportDTO {
  return {
    id: r.id,
    space: r.space,
    title: r.title,
    kind: r.kind,
    itemCount: r.itemCount,
    cutoff: r.cutoff ? r.cutoff.toISOString() : null,
    summary: r.summary,
    createdAt: r.createdAt.toISOString(),
    automatic: r.createdById == null,
  };
}

export async function listArchivedReports(): Promise<ArchivedReportDTO[]> {
  const space = await getActiveSpaceId();
  const rows = await prisma.archivedReport.findMany({
    where: { tenantId: TENANT_ID, space },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      space: true,
      title: true,
      kind: true,
      itemCount: true,
      cutoff: true,
      summary: true,
      createdById: true,
      createdAt: true,
    },
  });
  return rows.map(toDTO);
}

/** Devolve o HTML completo de um relatório arquivado (para abrir/baixar). */
export async function getArchivedReportHtml(
  id: string,
): Promise<{ title: string; html: string } | null> {
  const space = await getActiveSpaceId();
  const r = await prisma.archivedReport.findFirst({
    where: { id, tenantId: TENANT_ID, space },
    select: { title: true, html: true },
  });
  return r ?? null;
}

export async function deleteArchivedReport(id: string): Promise<void> {
  const space = await getActiveSpaceId();
  const r = await prisma.archivedReport.findFirst({
    where: { id, tenantId: TENANT_ID, space },
    select: { id: true },
  });
  if (!r) return;
  await prisma.archivedReport.delete({ where: { id } });
}
