import { prisma } from "@/lib/prisma";
import { BadRequestError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { deleteUpload, readUpload, saveUpload } from "@/lib/uploads/storage";

const TENANT_ID = "leadforge";
const MAX_FILE_BYTES = 25 * 1024 * 1024;

export interface SpaceFileDTO {
  id: string;
  space: string;
  title: string;
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: string;
  downloadUrl: string;
}

function toDTO(file: {
  id: string;
  space: string;
  title: string;
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: Date;
}): SpaceFileDTO {
  return {
    id: file.id,
    space: file.space,
    title: file.title,
    fileName: file.fileName,
    mimeType: file.mimeType,
    size: file.size,
    createdAt: file.createdAt.toISOString(),
    downloadUrl: `/api/painel/arquivos/files/${file.id}/download`,
  };
}

export async function listSpaceFiles(): Promise<SpaceFileDTO[]> {
  const space = await getActiveSpaceId();
  const files = await prisma.spaceFile.findMany({
    where: { tenantId: TENANT_ID, space },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      space: true,
      title: true,
      fileName: true,
      mimeType: true,
      size: true,
      createdAt: true,
    },
  });
  return files.map(toDTO);
}

export async function createSpaceFile(
  file: File,
  createdById: string,
): Promise<SpaceFileDTO> {
  const space = await getActiveSpaceId();
  if (file.size <= 0) throw new BadRequestError("Arquivo vazio.");
  if (file.size > MAX_FILE_BYTES) {
    throw new BadRequestError("Arquivo acima do limite de 25 MB.");
  }

  const saved = await saveUpload(file, `arquivos/${space}`);
  const created = await prisma.spaceFile.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: saved.fileName,
      fileName: saved.fileName,
      filePath: saved.filePath,
      mimeType: saved.mimeType,
      size: saved.size,
      createdById,
    },
    select: {
      id: true,
      space: true,
      title: true,
      fileName: true,
      mimeType: true,
      size: true,
      createdAt: true,
    },
  });
  return toDTO(created);
}

export async function getSpaceFileForDownload(id: string): Promise<{
  fileName: string;
  mimeType: string;
  size: number;
  buffer: Buffer;
} | null> {
  const space = await getActiveSpaceId();
  const file = await prisma.spaceFile.findFirst({
    where: { id, tenantId: TENANT_ID, space },
    select: {
      fileName: true,
      filePath: true,
      mimeType: true,
      size: true,
    },
  });
  if (!file) return null;
  return {
    fileName: file.fileName,
    mimeType: file.mimeType,
    size: file.size,
    buffer: await readUpload(file.filePath),
  };
}

export async function deleteSpaceFile(id: string): Promise<void> {
  const space = await getActiveSpaceId();
  const file = await prisma.spaceFile.findFirst({
    where: { id, tenantId: TENANT_ID, space },
    select: { id: true, filePath: true },
  });
  if (!file) return;
  await prisma.spaceFile.delete({ where: { id: file.id } });
  await deleteUpload(file.filePath);
}
