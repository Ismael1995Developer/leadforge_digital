/**
 * Repositório do módulo de Projetos de Engenharia — PostgreSQL (Prisma).
 * Board agrupado por etapa (escopo de um fluxo), tabela (todos os fluxos),
 * CRUD, soft delete, reordenação (drag-and-drop) e reprova/retorno.
 */

import { prisma } from "@backend/lib/prisma";
import type { Project, ProjectDocument, Prisma } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { saveUpload, deleteUpload } from "@backend/lib/uploads/storage";
import {
  getServiceType,
  getFlowBoardStages,
  REWORK_STAGE_ID,
  type ProjectFlowId,
} from "./config";
import type {
  ArchivedGroup,
  ProjectBoard,
  ProjectDTO,
  ProjectDocumentDTO,
  ProjectListFilters,
} from "./types";
import type { ProjectCreateInput, ProjectUpdateInput } from "./validation";

const TENANT_ID = "leadforge";

type ProjectWithClient = Project & { client?: { companyName: string } | null };

export function toProjectDTO(p: ProjectWithClient): ProjectDTO {
  return {
    ...p,
    data: (p.data as Record<string, unknown> | null) ?? {},
    stagesOverride: p.stagesOverride ?? null,
    dueDate: p.dueDate ? p.dueDate.toISOString() : null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    deletedAt: p.deletedAt ? p.deletedAt.toISOString() : null,
    clientName: p.client?.companyName ?? null,
  };
}

const includeClient = {
  client: { select: { companyName: true } },
} satisfies Prisma.ProjectInclude;

/** Deriva o fluxo a partir do serviceType (nunca confia no cliente). */
function flowOf(serviceType: string): ProjectFlowId {
  const svc = getServiceType(serviceType);
  if (!svc) throw new NotFoundError("Tipo de projeto inválido");
  return svc.flow;
}

function toPrismaData(input: ProjectCreateInput | ProjectUpdateInput) {
  const { dueDate, data, ...rest } = input;
  return {
    ...rest,
    ...(dueDate !== undefined
      ? { dueDate: dueDate ? new Date(dueDate) : null }
      : {}),
    ...(data !== undefined
      ? { data: data as unknown as Prisma.InputJsonValue }
      : {}),
  };
}

/** Próximo código sequencial dentro do prefixo (ex.: MICRO-0001, MICRO-0002). */
async function nextProjectCode(space: string, prefix: string): Promise<string> {
  const count = await prisma.project.count({
    where: { tenantId: TENANT_ID, space, code: { startsWith: `${prefix}-` } },
  });
  return `${prefix}-${String(count + 1).padStart(4, "0")}`;
}

async function baseWhere(): Promise<Prisma.ProjectWhereInput> {
  return {
    tenantId: TENANT_ID,
    space: await getActiveSpaceId(),
    deletedAt: null,
  };
}

/** Board de um fluxo: colunas = etapas do fluxo, cards agrupados por etapa. */
export async function getBoard(flow: ProjectFlowId): Promise<ProjectBoard> {
  const where = { ...(await baseWhere()), flow };

  const rows = await prisma.project.findMany({
    where,
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    include: includeClient,
  });

  const stages = getFlowBoardStages(flow);
  const board = Object.fromEntries(
    stages.map((s) => [s.id, [] as ProjectDTO[]]),
  ) as ProjectBoard;
  for (const row of rows) {
    // Etapa fora do board conhecido cai na primeira coluna (defensivo).
    (board[row.stage] ?? board[stages[0].id]).push(toProjectDTO(row));
  }
  return board;
}

/** Lista plana (visão Tabela / Cadastro) — todos os fluxos, com filtros. */
export async function listProjects(
  filters: ProjectListFilters = {},
): Promise<ProjectDTO[]> {
  const where = await baseWhere();
  if (filters.flow) where.flow = filters.flow;
  if (filters.serviceType) where.serviceType = filters.serviceType;
  if (filters.concessionaria) where.concessionaria = filters.concessionaria;
  if (filters.clientId) where.clientId = filters.clientId;
  if (filters.priority) where.priority = filters.priority;
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { code: { contains: q, mode: "insensitive" } },
    ];
  }

  const rows = await prisma.project.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }],
    include: includeClient,
  });
  return rows.map(toProjectDTO);
}

/** Aba Arquivos: TODO projeto (qualquer etapa) agrupado por cliente, com
 *  anexos — pasta viva desde a criação, não só ao concluir. */
export async function listArchived(): Promise<ArchivedGroup[]> {
  const where = await baseWhere();

  const rows = await prisma.project.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }],
    include: {
      ...includeClient,
      documents: { orderBy: { createdAt: "desc" } },
    },
  });

  const groups = new Map<string, ArchivedGroup>();
  for (const row of rows) {
    const key = row.clientId ?? "__none__";
    if (!groups.has(key)) {
      groups.set(key, {
        clientId: row.clientId,
        clientName: row.client?.companyName ?? "Sem cliente",
        projects: [],
      });
    }
    groups.get(key)!.projects.push({
      ...toProjectDTO(row),
      documents: row.documents.map(toDocumentDTO),
      pdfUrl: `/api/painel/projetos/${row.id}/pdf`,
    });
  }
  return Array.from(groups.values());
}

export async function getProject(id: string): Promise<ProjectDTO | null> {
  const space = await getActiveSpaceId();
  const p = await prisma.project.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: includeClient,
  });
  return p ? toProjectDTO(p) : null;
}

export async function createProject(
  input: ProjectCreateInput,
  userId?: string,
): Promise<ProjectDTO> {
  const space = await getActiveSpaceId();
  const flow = flowOf(input.serviceType);
  const stages = getFlowBoardStages(flow);
  const stage = input.stage ?? stages[0].id;
  const codePrefix = getServiceType(input.serviceType)?.codePrefix ?? "PRJ";

  const [count, code] = await Promise.all([
    prisma.project.count({
      where: { tenantId: TENANT_ID, space, flow, stage, deletedAt: null },
    }),
    nextProjectCode(space, codePrefix),
  ]);

  const p = await prisma.project.create({
    data: {
      ...(toPrismaData(input) as Prisma.ProjectUncheckedCreateInput),
      tenantId: TENANT_ID,
      space,
      flow,
      stage,
      code, // sempre gerado — não é mais editável pelo usuário
      position: count,
      createdById: userId ?? null,
    },
    include: includeClient,
  });
  return toProjectDTO(p);
}

export async function updateProject(
  id: string,
  input: ProjectUpdateInput,
): Promise<ProjectDTO> {
  const existing = await getProject(id);
  if (!existing) throw new NotFoundError("Projeto não encontrado");

  // Trocar o tipo de projeto pode trocar o fluxo (e, portanto, as etapas).
  const data = toPrismaData(input) as Prisma.ProjectUncheckedUpdateInput;
  if (input.serviceType && input.serviceType !== existing.serviceType) {
    const flow = flowOf(input.serviceType);
    data.flow = flow;
    // Se a etapa atual não existe no novo fluxo, volta para a inicial.
    const stages = getFlowBoardStages(flow);
    if (!stages.some((s) => s.id === existing.stage)) {
      data.stage = stages[0].id;
    }
  }

  const p = await prisma.project.update({
    where: { id },
    data,
    include: includeClient,
  });
  return toProjectDTO(p);
}

/**
 * Move o card para `stage` no índice `position` e renumera a coluna destino.
 * Reprova: ao entrar na coluna de reprova grava a etapa de origem (reworkFrom)
 * e o motivo; ao sair, limpa esses campos.
 */
export async function moveProject(
  id: string,
  stage: string,
  position: number,
  reworkReason?: string,
): Promise<void> {
  const space = await getActiveSpaceId();
  const moved = await prisma.project.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!moved) throw new NotFoundError("Projeto não encontrado");

  const others = await prisma.project.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      flow: moved.flow,
      stage,
      deletedAt: null,
      NOT: { id },
    },
    orderBy: { position: "asc" },
    select: { id: true },
  });

  const ordered = others.map((o) => o.id);
  const idx = Math.min(Math.max(0, position), ordered.length);
  ordered.splice(idx, 0, id);

  const enteringRework = stage === REWORK_STAGE_ID;
  const leavingRework = moved.stage === REWORK_STAGE_ID && !enteringRework;

  await prisma.$transaction([
    prisma.project.update({
      where: { id },
      data: {
        stage,
        ...(enteringRework
          ? {
              reworkFrom: moved.stage,
              ...(reworkReason !== undefined ? { reworkReason } : {}),
            }
          : {}),
        ...(leavingRework ? { reworkFrom: null, reworkReason: null } : {}),
      },
    }),
    ...ordered.map((projectId, i) =>
      prisma.project.update({
        where: { id: projectId },
        data: { position: i },
      }),
    ),
  ]);
}

export async function softDeleteProject(id: string): Promise<void> {
  const existing = await getProject(id);
  if (!existing) throw new NotFoundError("Projeto não encontrado");
  await prisma.project.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// ---------------------------------------------------------------------------
// Documentos anexados (upload em volume + vínculo projeto/cliente)
// ---------------------------------------------------------------------------

function toDocumentDTO(d: ProjectDocument): ProjectDocumentDTO {
  return {
    id: d.id,
    projectId: d.projectId,
    clientId: d.clientId,
    kind: d.kind,
    label: d.label,
    fileName: d.fileName,
    mimeType: d.mimeType,
    size: d.size,
    status: d.status,
    notes: d.notes,
    createdAt: d.createdAt.toISOString(),
    downloadUrl: `/api/painel/projetos/documentos/${d.id}/download`,
  };
}

export async function listProjectDocuments(
  projectId: string,
): Promise<ProjectDocumentDTO[]> {
  const project = await getProject(projectId);
  if (!project) throw new NotFoundError("Projeto não encontrado");
  const rows = await prisma.projectDocument.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(toDocumentDTO);
}

/** Salva o arquivo no volume e cria o registro (vinculado ao cliente do projeto). */
export async function addProjectDocument(
  projectId: string,
  file: File,
  kind: string,
  label?: string,
): Promise<ProjectDocumentDTO> {
  const project = await getProject(projectId);
  if (!project) throw new NotFoundError("Projeto não encontrado");

  const saved = await saveUpload(file, `projetos/${projectId}`);
  const doc = await prisma.projectDocument.create({
    data: {
      projectId,
      clientId: project.clientId ?? null,
      kind,
      label: label ?? null,
      fileName: saved.fileName,
      filePath: saved.filePath,
      mimeType: saved.mimeType,
      size: saved.size,
      status: "received",
    },
  });
  return toDocumentDTO(doc);
}

/** Documento + caminho físico (para a rota de download). */
export async function getProjectDocumentForDownload(
  docId: string,
): Promise<{ doc: ProjectDocument } | null> {
  const space = await getActiveSpaceId();
  const doc = await prisma.projectDocument.findFirst({
    where: {
      id: docId,
      project: { tenantId: TENANT_ID, space, deletedAt: null },
    },
  });
  return doc ? { doc } : null;
}

export async function deleteProjectDocument(docId: string): Promise<void> {
  const found = await getProjectDocumentForDownload(docId);
  if (!found) throw new NotFoundError("Documento não encontrado");
  if (found.doc.filePath) await deleteUpload(found.doc.filePath);
  await prisma.projectDocument.delete({ where: { id: docId } });
}
