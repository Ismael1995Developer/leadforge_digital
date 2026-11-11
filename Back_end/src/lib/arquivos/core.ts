/**
 * Núcleo de arquivos — Feature-017.4b.
 *
 * Envio, lista, download e exclusão de arquivos do espaço SEM nenhum efeito da
 * agência (relatórios arquivados, documentação de projeto, e-mail). É o que o
 * cliente SaaS opera, com cota de armazenamento (`storageMb`, D40).
 *
 * Isolamento:
 *  - tenant e espaço do escopo; toda leitura e escrita filtra pelos dois;
 *  - o arquivo físico mora em `tenants/<tenantId>/arquivos/<espaço>/`, nunca na
 *    pasta da agência. O caminho gravado é RELATIVO e SEMPRE conferido: o
 *    download recusa um caminho que não comece pela pasta do tenant, mesmo que a
 *    linha do banco diga outra coisa;
 *  - o download declara o tipo pela EXTENSÃO (nunca pelo `mimeType` gravado),
 *    com `nosniff` e abertura na aba só para imagem/PDF confirmados pelos bytes.
 *
 * Cota: o consumo (`SUM(size)`) é medido no servidor, em MB inteiros para cima,
 * dentro da transação do `withQuota`. O arquivo só chega ao disco depois da
 * decisão do plano; se a gravação da linha falhar, o arquivo é removido.
 */

import type { Prisma } from "@prisma/client";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { prisma } from "@backend/lib/prisma";
import { documentDownloadHeaders } from "@backend/lib/tickets/attachment-serving";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  deleteUpload,
  readUpload,
  saveUpload,
} from "@backend/lib/uploads/storage";

type Db = Prisma.TransactionClient | typeof prisma;

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MB = 1024 * 1024;

export interface CoreFileDTO {
  id: string;
  title: string;
  fileName: string;
  size: number;
  createdAt: string;
}

const select = {
  id: true,
  title: true,
  fileName: true,
  size: true,
  createdAt: true,
} satisfies Prisma.SpaceFileSelect;

function toDTO(f: {
  id: string;
  title: string;
  fileName: string;
  size: number;
  createdAt: Date;
}): CoreFileDTO {
  return { ...f, createdAt: f.createdAt.toISOString() };
}

async function scope() {
  return {
    tenantId: await getCurrentTenantId(),
    space: await getActiveSpaceId(),
  };
}

/** Pasta do tenant no volume. `tenantId` só tem [\w-], então não escapa dela. */
export function tenantStorageDir(tenantId: string, space: string): string {
  return `tenants/${tenantId}/arquivos/${space}`;
}

/** Megabytes inteiros para cima: o que a métrica `storageMb` mede. */
export const toMb = (bytes: number): number => Math.ceil(bytes / MB);

/** Armazenamento usado pelo tenant, em MB inteiros (para cima). */
export async function measureStorageMb(
  db: Db,
  tenantId: string,
): Promise<number> {
  const sum = await db.spaceFile.aggregate({
    where: { tenantId },
    _sum: { size: true },
  });
  return toMb(sum._sum.size ?? 0);
}

export async function listFilesCore(): Promise<CoreFileDTO[]> {
  const { tenantId, space } = await scope();
  const rows = await prisma.spaceFile.findMany({
    where: { tenantId, space },
    orderBy: { createdAt: "desc" },
    take: 200,
    select,
  });
  return rows.map(toDTO);
}

/**
 * Grava o arquivo no volume e a linha no banco. Chamada DENTRO do `write` do
 * `withQuota`: a decisão do plano já foi tomada. Se a linha falhar, o arquivo
 * físico é removido e o erro sobe.
 */
export async function createFileCore(
  tx: Db,
  file: File,
  createdById: string,
): Promise<{ file: CoreFileDTO; filePath: string }> {
  if (file.size <= 0) throw new BadRequestError("Arquivo vazio.");
  if (file.size > MAX_FILE_BYTES) {
    throw new BadRequestError("Arquivo acima do limite de 25 MB.");
  }
  const { tenantId, space } = await scope();
  const saved = await saveUpload(file, tenantStorageDir(tenantId, space));
  try {
    const row = await tx.spaceFile.create({
      data: {
        tenantId,
        space,
        title: saved.fileName,
        fileName: saved.fileName,
        filePath: saved.filePath,
        mimeType: saved.mimeType,
        size: saved.size,
        createdById,
      },
      select,
    });
    return { file: toDTO(row), filePath: saved.filePath };
  } catch (err) {
    await deleteUpload(saved.filePath);
    throw err;
  }
}

export async function getFileForDownloadCore(id: string): Promise<{
  buffer: Buffer;
  headers: Record<string, string>;
} | null> {
  const { tenantId, space } = await scope();
  const row = await prisma.spaceFile.findFirst({
    where: { id, tenantId, space },
    select: { fileName: true, filePath: true },
  });
  if (!row) return null;
  // Defesa em profundidade: o caminho precisa estar na pasta DESTE tenant.
  const dir = `${tenantStorageDir(tenantId, space)}/`;
  if (!row.filePath.startsWith(dir) || row.filePath.includes("..")) {
    throw new NotFoundError("Arquivo não encontrado");
  }
  let buffer: Buffer;
  try {
    buffer = await readUpload(row.filePath);
  } catch {
    throw new NotFoundError(
      "O arquivo não está mais disponível. Envie-o novamente.",
    );
  }
  return { buffer, headers: documentDownloadHeaders(row.fileName, buffer) };
}

/** Exclui a linha e devolve o caminho para o chamador apagar o arquivo físico. */
export async function deleteFileRowCore(tx: Db, id: string): Promise<string> {
  const { tenantId, space } = await scope();
  const row = await tx.spaceFile.findFirst({
    where: { id, tenantId, space },
    select: { id: true, filePath: true },
  });
  if (!row) throw new NotFoundError("Arquivo não encontrado");
  await tx.spaceFile.delete({ where: { id: row.id } });
  return row.filePath;
}

export { deleteUpload };
