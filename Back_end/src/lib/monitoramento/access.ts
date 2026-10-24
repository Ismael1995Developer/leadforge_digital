/**
 * Trilha de ACESSO — login, falha de login, logout e revogação.
 *
 * Separada da trilha de atividades porque responde a outra pergunta ("quem
 * entrou, de onde, quando") e porque a falha de login não tem usuário: ela
 * guarda o e-mail TENTADO, que é o que permite investigar força bruta.
 *
 * O que nunca entra aqui: senha, código 2FA, token de dispositivo confiável,
 * cookie. O e-mail tentado é o único dado pessoal, e existe pela finalidade
 * de segurança — o mesmo motivo pelo qual o IP é guardado e só exibido a
 * quem administra a conta.
 */

import type { UserAccessKind } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { logWarn } from "@backend/lib/observability/logger";
import { describeClient } from "./presence";

export interface AccessEventInput {
  tenantId: string;
  kind: UserAccessKind;
  userId?: string | null;
  /** Só em LOGIN_FAILED, e só o e-mail digitado. */
  emailAttempted?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

/**
 * Registra um acesso. Engole o erro: nunca impedir alguém de entrar (ou de
 * sair) porque a trilha falhou.
 */
export async function recordAccess(input: AccessEventInput): Promise<void> {
  try {
    await prisma.userAccessEvent.create({
      data: {
        tenantId: input.tenantId,
        kind: input.kind,
        userId: input.userId ?? null,
        emailAttempted: input.emailAttempted
          ? input.emailAttempted.slice(0, 200).toLowerCase()
          : null,
        ip: input.ip ?? null,
        client: describeClient(input.userAgent),
      },
    });
  } catch (error) {
    await logWarn({
      scope: "monitoramento",
      action: "record-access",
      message: "Falha ao registrar evento de acesso — o fluxo seguiu.",
      tenantId: input.tenantId,
      metadata: { kind: input.kind },
      error,
    });
  }
}

export interface AccessRowDTO {
  id: string;
  createdAt: string;
  userId: string | null;
  emailAttempted: string | null;
  kind: UserAccessKind;
  ip: string | null;
  client: string | null;
}

export interface AccessFilters {
  tenantId: string;
  from: Date;
  to: Date;
  userId?: string;
  kind?: UserAccessKind;
  /** IP é dado pessoal: sem isto, sai `null`. */
  canSeeIp: boolean;
  page?: number;
  pageSize?: number;
}

export interface PagedAccess {
  items: AccessRowDTO[];
  page: number;
  pageSize: number;
  total: number;
}

/** Histórico paginado no servidor. */
export async function listAccessEvents(f: AccessFilters): Promise<PagedAccess> {
  const page = Math.max(1, f.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, f.pageSize ?? 25));
  const where = {
    tenantId: f.tenantId,
    createdAt: { gte: f.from, lte: f.to },
    ...(f.userId ? { userId: f.userId } : {}),
    ...(f.kind ? { kind: f.kind } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.userAccessEvent.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.userAccessEvent.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      userId: r.userId,
      emailAttempted: r.emailAttempted,
      kind: r.kind,
      ip: f.canSeeIp ? r.ip : null,
      client: r.client,
    })),
    page,
    pageSize,
    total,
  };
}

/** Acessos por dia, para o gráfico — contagem agregada no banco. */
export async function accessCountsByDay(f: {
  tenantId: string;
  from: Date;
  to: Date;
  kind?: UserAccessKind;
}): Promise<{ key: string; count: number }[]> {
  const rows = await prisma.$queryRaw<{ dia: string; total: bigint }[]>`
    SELECT to_char(
             date_trunc('day', ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo'),
             'YYYY-MM-DD'
           ) AS dia,
           count(*) AS total
      FROM "UserAccessEvent"
     WHERE "tenantId" = ${f.tenantId}
       AND "createdAt" >= ${f.from}
       AND "createdAt" <= ${f.to}
       AND ("kind"::text = ${f.kind ?? null} OR ${f.kind ?? null} IS NULL)
     GROUP BY 1
     ORDER BY 1
  `;
  return rows.map((r) => ({ key: r.dia, count: Number(r.total) }));
}
