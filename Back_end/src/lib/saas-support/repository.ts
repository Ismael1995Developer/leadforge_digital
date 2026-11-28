/**
 * Chamados do cliente SaaS, lado do cliente (Feature-019.8).
 *
 * Alcance mínimo de propósito: este módulo é alcançado por rotas liberadas a
 * tenant SaaS e NÃO importa Tickets, CRM, e-mail nem automação. Registrar o
 * pedido é só gravar a linha; quem cria o Ticket na fila da agência é
 * `materialize.ts` (rotina da agência, fora de qualquer rota de tenant).
 *
 * Tudo é filtrado pela ORGANIZAÇÃO da sessão (resolvida do tenant no servidor,
 * nunca do corpo): outra organização recebe 404.
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import {
  ConflictError,
  NotFoundError,
  TooManyRequestsError,
} from "@backend/lib/api-errors";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";

import {
  supportStatusOf,
  type SupportCategory,
  type SupportRequestDetailDTO,
  type SupportRequestDTO,
} from "./types";
import type { SupportRequestInput } from "./validation";

type Db = PrismaClient;

/** Cinco pedidos por hora por pessoa: o suficiente, sem virar canal de spam. */
const RATE_MAX = 5;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const LIST_LIMIT = 50;

/** Organização do tenant da sessão; `null` fora de uma organização SaaS. */
export async function organizationIdOfTenant(
  db: Db,
  tenantId: string,
): Promise<string | null> {
  const org = await db.saasOrganization.findUnique({
    where: { tenantId },
    select: { id: true },
  });
  return org?.id ?? null;
}

const SELECT = {
  id: true,
  category: true,
  subject: true,
  createdAt: true,
  ticket: { select: { status: true, protocol: true } },
} as const;

type Row = {
  id: string;
  category: SupportCategory;
  subject: string;
  createdAt: Date;
  ticket: { status: string; protocol: string | null } | null;
};

function toDTO(row: Row): SupportRequestDTO {
  return {
    id: row.id,
    category: row.category,
    subject: row.subject,
    status: supportStatusOf(row.ticket?.status ?? null),
    protocol: row.ticket?.protocol ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listSupportRequests(
  db: Db,
  organizationId: string,
): Promise<SupportRequestDTO[]> {
  const rows = await db.saasSupportRequest.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    take: LIST_LIMIT,
    select: SELECT,
  });
  return rows.map(toDTO);
}

export async function getSupportRequest(
  db: Db,
  organizationId: string,
  id: string,
): Promise<SupportRequestDetailDTO> {
  const row = await db.saasSupportRequest.findFirst({
    where: { id, organizationId },
    select: { ...SELECT, description: true },
  });
  if (!row) throw new NotFoundError("chamado inexistente");
  return { ...toDTO(row), description: row.description };
}

/**
 * Registra o pedido da organização. Idempotente pela chave do formulário: o
 * mesmo envio repetido devolve o mesmo pedido; a chave de OUTRA organização é
 * recusada sem revelar nada.
 */
export async function createSupportRequest(
  db: Db,
  input: {
    organizationId: string;
    userId: string;
    /**
     * Chave do limite de envios; padrão = o usuário. Feature-044: o chamado do
     * LegisPro limita por escritório e por quem abriu lá.
     */
    rateKey?: string;
    /** Feature-063: o sistema pode abrir com categoria própria (`LEGAL_MONITORING`). */
    data: Omit<SupportRequestInput, "category"> & { category: SupportCategory };
  },
): Promise<{ request: SupportRequestDTO; created: boolean }> {
  const existing = await db.saasSupportRequest.findUnique({
    where: { idempotencyKey: input.data.idempotencyKey },
    select: { ...SELECT, organizationId: true },
  });
  if (existing) {
    if (existing.organizationId !== input.organizationId) {
      throw new ConflictError("Não foi possível registrar o chamado.");
    }
    return { request: toDTO(existing), created: false };
  }

  const allowed = await consumeSharedRateLimit(
    `saas-support:${input.rateKey ?? input.userId}`,
    RATE_MAX,
    RATE_WINDOW_MS,
  );
  if (!allowed.ok) {
    throw new TooManyRequestsError(
      "Você abriu muitos chamados em pouco tempo. Tente de novo mais tarde.",
    );
  }

  try {
    const row = await db.saasSupportRequest.create({
      data: {
        organizationId: input.organizationId,
        requesterUserId: input.userId,
        category: input.data.category,
        subject: input.data.subject,
        description: input.data.description,
        idempotencyKey: input.data.idempotencyKey,
      },
      select: SELECT,
    });
    return { request: toDTO(row), created: true };
  } catch (error) {
    // Dois envios simultâneos com a mesma chave: o segundo lê o primeiro.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const again = await db.saasSupportRequest.findUnique({
        where: { idempotencyKey: input.data.idempotencyKey },
        select: { ...SELECT, organizationId: true },
      });
      if (again && again.organizationId === input.organizationId) {
        return { request: toDTO(again), created: false };
      }
    }
    throw error;
  }
}
