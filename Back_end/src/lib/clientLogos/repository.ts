/**
 * Logos de clientes da faixa de credibilidade em <ProvaSocial /> — editável
 * em Comercial > Website. Sempre do espaço "marketing" (é conteúdo do site
 * público, não do CRM do espaço ativo do admin) — mesmo padrão de
 * lib/sitePackages e lib/provaSocial.
 */

import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { saveUpload, deleteUpload } from "@backend/lib/uploads/storage";
import {
  detectLogoFormat,
  LOGO_FORMATS_LABEL,
} from "@backend/lib/uploads/logo-image";
import type { ClientLogo } from "@prisma/client";
import type { ClientLogoDTO, PublicClientLogoDTO } from "./types";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const LOGO_MAX_BYTES = 2 * 1024 * 1024;

function toDTO(row: ClientLogo): ClientLogoDTO {
  return {
    id: row.id,
    nome: row.nome,
    logoUrl: `/api/public/logos-clientes/${row.id}/imagem`,
    active: row.active,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Lista completa (ativos e inativos) — usada pelo painel. */
export async function listClientLogos(): Promise<ClientLogoDTO[]> {
  const rows = await prisma.clientLogo.findMany({
    where: { tenantId: TENANT_ID, space: SPACE },
    orderBy: { sortOrder: "asc" },
  });
  return rows.map(toDTO);
}

/** Só os ativos, ordenados — usada por <ProvaSocial /> (site público). */
export async function listActiveClientLogosForDisplay(): Promise<
  PublicClientLogoDTO[]
> {
  const rows = await prisma.clientLogo.findMany({
    where: { tenantId: TENANT_ID, space: SPACE, active: true },
    orderBy: { sortOrder: "asc" },
  });
  return rows.map((row) => ({
    id: row.id,
    nome: row.nome,
    logoUrl: `/api/public/logos-clientes/${row.id}/imagem`,
  }));
}

export async function createClientLogo(
  nome: string,
  file: File,
): Promise<ClientLogoDTO> {
  if (file.size > LOGO_MAX_BYTES) {
    throw new BadRequestError("Imagem muito grande (máx. 2MB).");
  }
  // O formato vem dos BYTES, nunca do MIME nem do nome informados (SVG,
  // inclusive, é recusado: conteúdo ativo na origem do painel).
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = detectLogoFormat(bytes);
  if (!format) {
    throw new BadRequestError(`Envie uma imagem ${LOGO_FORMATS_LABEL}.`);
  }

  // A extensão gravada é a do formato real: é por ela que a rota pública
  // escolhe o Content-Type.
  const safeFile = new File([bytes], `logo${format.ext}`, {
    type: format.mime,
  });
  const saved = await saveUpload(safeFile, "site/logos-clientes");
  const count = await prisma.clientLogo.count({
    where: { tenantId: TENANT_ID, space: SPACE },
  });

  const row = await prisma.clientLogo.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      nome: nome.trim(),
      logoPath: saved.filePath,
      sortOrder: count,
    },
  });
  return toDTO(row);
}

export async function updateClientLogo(
  id: string,
  input: { nome?: string; active?: boolean },
): Promise<ClientLogoDTO> {
  const existing = await prisma.clientLogo.findFirst({
    where: { id, tenantId: TENANT_ID, space: SPACE },
  });
  if (!existing) throw new NotFoundError("Logo não encontrado");

  const row = await prisma.clientLogo.update({
    where: { id },
    data: {
      ...(input.nome !== undefined ? { nome: input.nome.trim() } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    },
  });
  return toDTO(row);
}

export async function deleteClientLogo(id: string): Promise<void> {
  const existing = await prisma.clientLogo.findFirst({
    where: { id, tenantId: TENANT_ID, space: SPACE },
  });
  if (!existing) throw new NotFoundError("Logo não encontrado");

  await deleteUpload(existing.logoPath);
  await prisma.clientLogo.delete({ where: { id } });
}

export async function reorderClientLogos(ids: string[]): Promise<void> {
  await prisma.$transaction(
    ids.map((id, index) =>
      prisma.clientLogo.updateMany({
        where: { id, tenantId: TENANT_ID, space: SPACE },
        data: { sortOrder: index },
      }),
    ),
  );
}

/** Caminho de armazenamento (para servir publicamente). */
export async function getClientLogoPath(id: string): Promise<string | null> {
  const row = await prisma.clientLogo.findFirst({
    where: { id, tenantId: TENANT_ID, space: SPACE },
    select: { logoPath: true },
  });
  return row?.logoPath ?? null;
}
