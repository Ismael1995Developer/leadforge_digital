/**
 * Retenção de cards concluídos + aba "Arquivos".
 *
 * runRetention() roda FORA de escopo de requisição (acionado pelo cron/N8N):
 * para cada espaço, acha os cards concluídos há mais de 30 dias, gera 1
 * relatório, envia por e-mail, salva o relatório (aba Arquivos) e APAGA os
 * cards do banco. Itens com anexo/documento são preservados (hoje: projetos da
 * Ultratech com documentos). As funções de leitura (lista/abrir/excluir) rodam
 * no painel e usam o espaço ativo.
 *
 * "Concluído há 30 dias" usa `updatedAt` como aproximação da data de conclusão
 * (não-destrutivo: um card editado recentemente NÃO é removido).
 */

import { prisma } from "@/lib/prisma";
import { getEmailConfig, sendEmail } from "@/lib/email";
import { getSpace, SPACE_IDS } from "@/lib/spaces/config";
import type { SpaceId } from "@/lib/spaces/config";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { DONE_STAGE_IDS } from "@/lib/projetos/config";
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

/** Coleta os cards concluídos de um espaço (Tarefas ou Projetos) já filtrando
 *  os que têm anexo/documento. Devolve os itens (p/ relatório) e os ids. */
async function collectExpired(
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
    const rows = await prisma.project.findMany({
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        stage: { in: DONE_STAGE_IDS },
        updatedAt: { lt: cutoff },
      },
      select: {
        id: true,
        title: true,
        code: true,
        concessionaria: true,
        uf: true,
        updatedAt: true,
        _count: { select: { documents: true } },
      },
      orderBy: { updatedAt: "asc" },
    });
    // Preserva projetos com anexo/documento.
    const keep = rows.filter((r) => r._count.documents === 0);
    return {
      kindLabel: "projetos",
      projectIds: keep.map((r) => r.id),
      taskIds: [],
      items: keep.map((r) => ({
        label: r.code ? `${r.code} — ${r.title}` : r.title,
        sub: [r.concessionaria, r.uf].filter(Boolean).join(" / ") || undefined,
        date: r.updatedAt.toISOString(),
      })),
    };
  }

  const doneStatuses = getSpace(space).board.doneStatuses;
  const rows = await prisma.task.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      deletedAt: null,
      status: { in: doneStatuses },
      updatedAt: { lt: cutoff },
    },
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
  const { items, taskIds, projectIds, kindLabel } = await collectExpired(
    space,
    cutoff,
  );
  if (items.length === 0) return { space, archived: 0, reportId: null };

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

  // E-mail (best-effort — não bloqueia o arquivamento).
  try {
    const to = getEmailConfig().from.address;
    if (to) {
      await sendEmail({
        to,
        subject: retentionSubject(meta, items.length),
        html,
        text: renderRetentionText(items, meta),
        senderProfile: "UPDATES",
      });
    }
  } catch {
    /* segue mesmo sem e-mail */
  }

  // Salva o relatório e apaga os cards (cascade cuida de filhos).
  const report = await prisma.archivedReport.create({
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

  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  if (projectIds.length) {
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
  }

  return { space, archived: items.length, reportId: report.id };
}

/** Roda a retenção em todos os espaços. Acionado pelo cron/N8N. */
export async function runRetention(
  opts: { now?: Date } = {},
): Promise<{ results: RetentionSpaceResult[]; totalArchived: number }> {
  const now = opts.now ?? new Date();
  const results: RetentionSpaceResult[] = [];
  for (const space of SPACE_IDS) {
    results.push(await runForSpace(space, now));
  }
  return {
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
