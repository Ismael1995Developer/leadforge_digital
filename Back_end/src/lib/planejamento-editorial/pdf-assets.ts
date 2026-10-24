/**
 * Resolução dos logos (LeadForge + cliente) pro PDF do Planejamento
 * Editorial. Server-only (importa Prisma via os repositórios de marca e
 * onboarding) — mantido fora de `pdf.ts` de propósito, pra esse continuar
 * puro/testável com bytes fake, sem precisar mockar banco.
 *
 * Nunca deixa uma falha de logo (ausente, formato não suportado, arquivo
 * corrompido/sumido do disco) impedir a geração do PDF — cada resolução é
 * isolada e devolve `null` silenciosamente quando não dá certo.
 */

import { getActiveLogo } from "@backend/lib/marca/repository";
import { getClientLatestLogo } from "@backend/lib/onboarding/repository";
import { readUpload } from "@backend/lib/uploads/storage";

export interface ResolvedLogo {
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg";
}

/** pdf-lib só embute PNG/JPEG nativamente — SVG e WebP caem no fallback (sem imagem). */
function normalizeMime(mimeType: string): "image/png" | "image/jpeg" | null {
  if (mimeType === "image/png") return "image/png";
  if (mimeType === "image/jpeg" || mimeType === "image/jpg")
    return "image/jpeg";
  return null;
}

function parseDataUri(
  dataUri: string,
): { mimeType: string; bytes: Uint8Array } | null {
  const match = dataUri.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  const [, mimeType, b64] = match;
  return { mimeType, bytes: new Uint8Array(Buffer.from(b64, "base64")) };
}

async function resolveLeadforgeLogo(): Promise<ResolvedLogo | null> {
  try {
    const dataUri = await getActiveLogo();
    if (!dataUri) return null;
    const parsed = parseDataUri(dataUri);
    if (!parsed) return null;
    const mimeType = normalizeMime(parsed.mimeType);
    if (!mimeType) return null;
    return { bytes: parsed.bytes, mimeType };
  } catch {
    return null;
  }
}

async function resolveClientLogo(
  clientId: string,
): Promise<ResolvedLogo | null> {
  try {
    const doc = await getClientLatestLogo(clientId);
    if (!doc) return null;
    const mimeType = normalizeMime(doc.mimeType);
    if (!mimeType) return null;
    const bytes = await readUpload(doc.filePath);
    return { bytes: new Uint8Array(bytes), mimeType };
  } catch {
    return null;
  }
}

export interface ResolvedPdfLogos {
  client: ResolvedLogo | null;
  leadforge: ResolvedLogo | null;
}

/** Resolve os dois logos em paralelo — falha em um nunca afeta o outro. */
export async function resolvePdfLogos(
  clientId: string,
): Promise<ResolvedPdfLogos> {
  const [client, leadforge] = await Promise.all([
    resolveClientLogo(clientId),
    resolveLeadforgeLogo(),
  ]);
  return { client, leadforge };
}

/** Versão leve pro modal saber se há logo cadastrado, sem devolver bytes. */
export async function getPdfLogoStatus(
  clientId: string,
): Promise<{ hasClientLogo: boolean; hasLeadforgeLogo: boolean }> {
  const logos = await resolvePdfLogos(clientId);
  return {
    hasClientLogo: logos.client !== null,
    hasLeadforgeLogo: logos.leadforge !== null,
  };
}
