/**
 * Modelos .docx do gerador oficial — parte DINÂMICA.
 *
 * Resolução de qual modelo usar para (espaço, documento, concessionária):
 *   1. DocTemplate enviado e específico da concessionária (mais específico);
 *   2. DocTemplate enviado genérico (concessionaria = null) para o documento;
 *   3. modelo EMBUTIDO no repo (DocumentTemplate.docxTemplate em
 *      Front_End/public/doc-templates/), quando existir.
 *
 * Adicionar/trocar modelo de uma concessionária = upload (sem deploy).
 */

import path from "path";
import { promises as fs } from "fs";
import { prisma } from "@backend/lib/prisma";
import type { DocTemplate } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  saveUpload,
  readUpload,
  deleteUpload,
} from "@backend/lib/uploads/storage";
import { getProjectDocuments, type DocumentTemplate } from "./config";

const TENANT_ID = "leadforge";

export interface DocTemplateDTO {
  id: string;
  docId: string;
  concessionaria: string | null;
  label: string | null;
  fileName: string;
  active: boolean;
  createdAt: string;
}

function toDTO(t: DocTemplate): DocTemplateDTO {
  return {
    id: t.id,
    docId: t.docId,
    concessionaria: t.concessionaria,
    label: t.label,
    fileName: t.fileName,
    active: t.active,
    createdAt: t.createdAt.toISOString(),
  };
}

/** Caminho do modelo EMBUTIDO (em Front_End/public/doc-templates). */
function builtinPath(file: string): string {
  return path.join(process.cwd(), "Front_End", "public", "doc-templates", file);
}

/** Há algum modelo (embutido ou enviado) disponível para o documento? */
export async function hasTemplate(
  doc: DocumentTemplate,
  concessionaria?: string | null,
): Promise<boolean> {
  if (doc.docxTemplate) return true;
  const space = await getActiveSpaceId();
  const found = await prisma.docTemplate.findFirst({
    where: {
      tenantId: TENANT_ID,
      space,
      docId: doc.id,
      active: true,
      OR: [
        { concessionaria: concessionaria ?? null },
        { concessionaria: null },
      ],
    },
    select: { id: true },
  });
  return Boolean(found);
}

/** Bytes do modelo a usar (enviado mais específico, senão embutido). */
export async function resolveTemplateBytes(
  doc: DocumentTemplate,
  concessionaria?: string | null,
): Promise<Buffer | null> {
  const space = await getActiveSpaceId();

  // 1/2) Upload: prioriza o da concessionária; depois o genérico.
  const uploads = await prisma.docTemplate.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      docId: doc.id,
      active: true,
      OR: [
        { concessionaria: concessionaria ?? null },
        { concessionaria: null },
      ],
    },
  });
  if (uploads.length) {
    uploads.sort((a, b) => {
      const aSpec = a.concessionaria === concessionaria ? 0 : 1;
      const bSpec = b.concessionaria === concessionaria ? 0 : 1;
      if (aSpec !== bSpec) return aSpec - bSpec;
      return b.createdAt.getTime() - a.createdAt.getTime();
    });
    return readUpload(uploads[0].filePath);
  }

  // 3) Embutido.
  if (doc.docxTemplate) {
    try {
      return await fs.readFile(builtinPath(doc.docxTemplate));
    } catch {
      return null;
    }
  }
  return null;
}

export async function listDocTemplates(
  filters: { docId?: string; concessionaria?: string | null } = {},
): Promise<DocTemplateDTO[]> {
  const space = await getActiveSpaceId();
  const rows = await prisma.docTemplate.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      ...(filters.docId ? { docId: filters.docId } : {}),
      ...(filters.concessionaria !== undefined
        ? { concessionaria: filters.concessionaria }
        : {}),
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(toDTO);
}

export async function createDocTemplate(
  file: File,
  docId: string,
  concessionaria: string | null,
  label: string | null,
  userId?: string,
): Promise<DocTemplateDTO> {
  const space = await getActiveSpaceId();
  const saved = await saveUpload(file, `doc-templates/${space}/${docId}`);
  const row = await prisma.docTemplate.create({
    data: {
      tenantId: TENANT_ID,
      space,
      docId,
      concessionaria: concessionaria || null,
      label: label || null,
      fileName: saved.fileName,
      filePath: saved.filePath,
      mimeType: saved.mimeType,
      size: saved.size,
      createdById: userId ?? null,
    },
  });
  return toDTO(row);
}

export async function deleteDocTemplate(id: string): Promise<void> {
  const space = await getActiveSpaceId();
  const row = await prisma.docTemplate.findFirst({
    where: { id, tenantId: TENANT_ID, space },
  });
  if (!row) throw new NotFoundError("Modelo não encontrado");
  if (row.filePath) await deleteUpload(row.filePath);
  await prisma.docTemplate.delete({ where: { id } });
}

/** Documentos de um projeto que TÊM gerador disponível (embutido ou enviado). */
export async function documentsWithGenerator(
  serviceType: string,
  concessionaria?: string | null,
): Promise<string[]> {
  const docs = getProjectDocuments(serviceType, concessionaria);
  const out: string[] = [];
  for (const d of docs) {
    if (await hasTemplate(d, concessionaria)) out.push(d.id);
  }
  return out;
}
