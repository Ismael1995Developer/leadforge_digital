import { prisma } from "@backend/lib/prisma";
import { BadRequestError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import type { SpaceId } from "@backend/lib/spaces/config";
import {
  deleteUpload,
  readUpload,
  saveUpload,
} from "@backend/lib/uploads/storage";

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

async function storeSpaceFile(
  space: string,
  file: File,
  title: string | null,
  createdById: string | null,
): Promise<{ file: SpaceFileDTO; filePath: string }> {
  if (file.size <= 0) throw new BadRequestError("Arquivo vazio.");
  if (file.size > MAX_FILE_BYTES) {
    throw new BadRequestError("Arquivo acima do limite de 25 MB.");
  }

  const saved = await saveUpload(file, `arquivos/${space}`);
  const created = await prisma.spaceFile.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: title ?? saved.fileName,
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
  return { file: toDTO(created), filePath: saved.filePath };
}

export async function createSpaceFile(
  file: File,
  createdById: string,
): Promise<SpaceFileDTO> {
  const space = await getActiveSpaceId();
  return (await storeSpaceFile(space, file, null, createdById)).file;
}

/**
 * Arquivo gerado pelo sistema (ex.: documentação do projeto). Roda fora do
 * contexto da tela, então o espaço vem explícito — nunca do cookie. Devolve
 * também o caminho no volume para quem precisa anexá-lo a um e-mail; o DTO
 * continua sem ele.
 */
export async function createGeneratedSpaceFile(input: {
  space: SpaceId;
  file: File;
  title: string;
  createdById: string | null;
}): Promise<{ file: SpaceFileDTO; filePath: string }> {
  return storeSpaceFile(
    input.space,
    input.file,
    input.title,
    input.createdById,
  );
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
