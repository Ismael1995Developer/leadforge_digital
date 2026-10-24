/**
 * Mídia (capa/carrossel/vídeo) de um item do Calendário Editorial. `position`
 * 0 é sempre a capa exibida no chip do calendário — novas mídias entram no
 * fim da lista. Upload em disco (ver lib/uploads/storage).
 */

import { prisma } from "@backend/lib/prisma";
import { NotFoundError, BadRequestError } from "@backend/lib/api";
import { saveUpload, deleteUpload } from "@backend/lib/uploads/storage";
import { assertContentPostExists } from "./repository";
import type { ContentPostMediaDTO } from "./types";

const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const VIDEO_MAX_BYTES = 100 * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

function toDTO(m: {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  position: number;
}): ContentPostMediaDTO {
  return {
    id: m.id,
    fileName: m.fileName,
    mimeType: m.mimeType,
    size: m.size,
    position: m.position,
    kind: m.mimeType.startsWith("video/") ? "video" : "image",
  };
}

/** Adiciona uma mídia ao fim da lista do post (nova capa se for a primeira). */
export async function addPostMedia(
  postId: string,
  file: File,
): Promise<ContentPostMediaDTO> {
  await assertContentPostExists(postId);

  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    throw new BadRequestError(
      "Formato não suportado. Envie JPG, PNG, WEBP, GIF, MP4, WEBM ou MOV.",
    );
  }
  const isVideo = file.type.startsWith("video/");
  const maxBytes = isVideo ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES;
  if (file.size > maxBytes) {
    throw new BadRequestError(
      isVideo
        ? "Vídeo muito grande (máx. 100MB)."
        : "Imagem muito grande (máx. 8MB).",
    );
  }

  const count = await prisma.contentPostMedia.count({ where: { postId } });
  const saved = await saveUpload(file, `calendario/${postId}`);

  const m = await prisma.contentPostMedia.create({
    data: {
      postId,
      filePath: saved.filePath,
      fileName: saved.fileName,
      mimeType: saved.mimeType,
      size: saved.size,
      position: count,
    },
  });
  return toDTO(m);
}

/** Remove uma mídia e renumera as posições restantes (a capa nunca fica "vazia" com gap). */
export async function removePostMedia(
  postId: string,
  mediaId: string,
): Promise<void> {
  const media = await prisma.contentPostMedia.findFirst({
    where: { id: mediaId, postId },
  });
  if (!media) throw new NotFoundError("Mídia não encontrada");

  await deleteUpload(media.filePath);
  await prisma.contentPostMedia.delete({ where: { id: mediaId } });

  const remaining = await prisma.contentPostMedia.findMany({
    where: { postId },
    orderBy: { position: "asc" },
  });
  await Promise.all(
    remaining.map((m, index) =>
      m.position === index
        ? Promise.resolve()
        : prisma.contentPostMedia.update({
            where: { id: m.id },
            data: { position: index },
          }),
    ),
  );
}

/** Caminho de armazenamento da mídia (para servir o arquivo autenticado). */
export async function getPostMediaForDownload(mediaId: string): Promise<{
  filePath: string;
  fileName: string;
  mimeType: string;
} | null> {
  const m = await prisma.contentPostMedia.findUnique({
    where: { id: mediaId },
    select: { filePath: true, fileName: true, mimeType: true },
  });
  return m;
}
