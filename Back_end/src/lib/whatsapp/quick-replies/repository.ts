/**
 * Repositório dos atalhos de mensagem rápida do WhatsApp (por espaço).
 * Gerenciados no painel (Configurações, admin) e usados no compositor do chat.
 */

import { prisma } from "@backend/lib/prisma";
import type { WaQuickReply } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import type { QuickReplyDTO } from "./types";
import type {
  CreateQuickReplyInput,
  UpdateQuickReplyInput,
} from "./validation";

const TENANT_ID = "leadforge";

function toDTO(q: WaQuickReply): QuickReplyDTO {
  return {
    id: q.id,
    space: q.space,
    title: q.title,
    shortcut: q.shortcut,
    text: q.text,
    createdAt: q.createdAt.toISOString(),
    updatedAt: q.updatedAt.toISOString(),
  };
}

export async function listQuickReplies(
  space: string,
): Promise<QuickReplyDTO[]> {
  const rows = await prisma.waQuickReply.findMany({
    where: { tenantId: TENANT_ID, space },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(toDTO);
}

export async function createQuickReply(
  input: CreateQuickReplyInput,
): Promise<QuickReplyDTO> {
  const created = await prisma.waQuickReply.create({
    data: {
      tenantId: TENANT_ID,
      space: input.space,
      title: input.title,
      shortcut: input.shortcut ?? null,
      text: input.text,
    },
  });
  return toDTO(created);
}

export async function updateQuickReply(
  id: string,
  input: UpdateQuickReplyInput,
): Promise<QuickReplyDTO> {
  const existing = await prisma.waQuickReply.findFirst({
    where: { id, tenantId: TENANT_ID },
  });
  if (!existing) throw new NotFoundError("Atalho não encontrado.");
  const updated = await prisma.waQuickReply.update({
    where: { id },
    data: {
      title: input.title ?? undefined,
      text: input.text ?? undefined,
      // undefined = não mexe; null = limpa o atalho.
      shortcut: input.shortcut === undefined ? undefined : input.shortcut,
    },
  });
  return toDTO(updated);
}

export async function deleteQuickReply(id: string): Promise<void> {
  const existing = await prisma.waQuickReply.findFirst({
    where: { id, tenantId: TENANT_ID },
  });
  if (!existing) throw new NotFoundError("Atalho não encontrado.");
  await prisma.waQuickReply.delete({ where: { id } });
}
