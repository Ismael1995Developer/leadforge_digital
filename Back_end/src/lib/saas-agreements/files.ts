/**
 * Logotipo e termo do convênio (Feature-079). Só o Master envia e lê; não há
 * rota pública. O formato vem dos BYTES, nunca do nome nem do MIME.
 */

import type { PrismaClient } from "@prisma/client";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import {
  documentDownloadHeaders,
  safeContentType,
} from "@backend/lib/tickets/attachment-serving";
import {
  SIGNATURE_HEAD_BYTES,
  verifySignature,
} from "@backend/lib/tickets/file-signature";
import {
  LOGO_FORMATS_LABEL,
  detectLogoFormat,
  logoServingHeaders,
} from "@backend/lib/uploads/logo-image";
import {
  deleteUpload,
  readUpload,
  saveUpload,
} from "@backend/lib/uploads/storage";

import { auditAgreement } from "./admin";

export const AGREEMENT_LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const AGREEMENT_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export type AgreementFileKind = "logo" | "document";

const DIR = "saas/convenios";

/** Confere o arquivo e devolve o que gravar. Lança 400. */
export async function checkAgreementFile(
  kind: AgreementFileKind,
  file: File,
): Promise<File> {
  const max =
    kind === "logo" ? AGREEMENT_LOGO_MAX_BYTES : AGREEMENT_DOCUMENT_MAX_BYTES;
  if (file.size > max) {
    throw new BadRequestError(
      `Arquivo muito grande (máx. ${max / 1024 / 1024} MB).`,
    );
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (kind === "logo") {
    const format = detectLogoFormat(bytes);
    if (!format) {
      throw new BadRequestError(`Envie uma imagem ${LOGO_FORMATS_LABEL}.`);
    }
    return new File([bytes], `logo${format.ext}`, { type: format.mime });
  }
  if (
    !verifySignature("termo.pdf", bytes.subarray(0, SIGNATURE_HEAD_BYTES)).ok
  ) {
    throw new BadRequestError("Envie o termo em PDF.");
  }
  const name = file.name
    .replace(/[\u0000-\u001F/\\]/g, "")
    .replace(/\.[^.]*$/, "")
    .trim()
    .slice(0, 120);
  return new File([bytes], `${name || "termo"}.pdf`, {
    type: "application/pdf",
  });
}

export async function saveAgreementFile(
  db: PrismaClient,
  actorId: string,
  id: string,
  kind: AgreementFileKind,
  input: File,
): Promise<{ ok: true }> {
  const current = await db.saasPartnerAgreement.findUnique({ where: { id } });
  if (!current) throw new NotFoundError("convênio inexistente");
  if (current.status === "ENDED") {
    throw new BadRequestError("Convênio encerrado não pode ser alterado.");
  }
  const file = await checkAgreementFile(kind, input);
  const saved = await saveUpload(file, `${DIR}/${id}`);
  let row;
  try {
    row = await db.saasPartnerAgreement.update({
      where: { id },
      data:
        kind === "logo"
          ? { logoPath: saved.filePath, updatedById: actorId }
          : {
              documentPath: saved.filePath,
              documentName: file.name,
              updatedById: actorId,
            },
    });
  } catch (error) {
    await deleteUpload(saved.filePath);
    throw error;
  }
  // O logo antigo não tem valor; o termo antigo fica no volume, de propósito.
  if (kind === "logo" && current.logoPath) await deleteUpload(current.logoPath);
  await auditAgreement(actorId, "updated", row, [kind]);
  return { ok: true };
}

export async function readAgreementFile(
  db: PrismaClient,
  id: string,
  kind: AgreementFileKind,
): Promise<{ body: Buffer; headers: Record<string, string> }> {
  const row = await db.saasPartnerAgreement.findUnique({
    where: { id },
    select: { logoPath: true, documentPath: true, documentName: true },
  });
  const path = kind === "logo" ? row?.logoPath : row?.documentPath;
  if (!path) throw new NotFoundError("arquivo inexistente");
  const body = await readUpload(path).catch(() => {
    throw new NotFoundError("arquivo inexistente");
  });
  return {
    body,
    headers:
      kind === "logo"
        ? {
            ...logoServingHeaders(safeContentType(path)),
            "Cache-Control": "private, no-store",
          }
        : documentDownloadHeaders(row!.documentName ?? "termo.pdf", body),
  };
}
