/**
 * Chaves de acesso à API dos agentes de IA (`User.kind = AI`) — decisão do
 * proprietário, 2026-10-06. A IA nunca entra pela tela de login (ver
 * `canLoginWithPassword`); cada agente tem a(s) sua(s) chave(s), e tudo o
 * que fizer fica no nome dele.
 *
 * Esta etapa só GERA, LISTA e REVOGA. Aceitar a chave na autenticação é a
 * etapa seguinte (resolução de quem chama por requisição).
 *
 * Regras:
 * - O segredo aparece UMA vez, na resposta da geração. No banco fica só o
 *   SHA-256 (`keyHash`) e o começo visível (`prefix`), que identifica a chave
 *   na tela sem revelá-la. Nunca logar a chave — nem no erro.
 * - Gerar e revogar é como definir senha: dono da conta ou Master, com o
 *   tenant provado (`requireOwnerScope` na rota) e o alvo provado membro do
 *   mesmo tenant (`loadTenantMember` + `assertCanManage`).
 * - Só agente de IA ativo recebe chave nova; pessoa entra pelo login com 2FA.
 * - Revogar é definitivo e idempotente; a linha fica para auditoria.
 */

import { randomBytes } from "node:crypto";
import type { UserApiKey } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/api";
import { sha256Hex } from "@/lib/shared/crypto";
import { recordActivity } from "@/lib/auditoria/repository";
import {
  assertCanManage,
  loadTenantMember,
  type UserScope,
} from "./tenant-scope";
import type { CreateApiKeyInput } from "./validation";

/** Toda chave começa assim — facilita reconhecer (e varrer) vazamentos. */
export const API_KEY_PREFIX = "lfk_";

/** Teto de chaves ATIVAS por agente: rotação cabe, chave esquecida não. */
export const MAX_ACTIVE_KEYS_PER_AGENT = 5;

export type ApiKeyStatus = "ACTIVE" | "EXPIRED" | "REVOKED";

export interface ApiKeyDTO {
  id: string;
  name: string;
  prefix: string;
  status: ApiKeyStatus;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/**
 * `lfk_<8 hex>_<43 base64url>` — 32 bytes aleatórios de segredo. O trecho
 * hex é o `prefix` visível; o resto nunca sai do momento da geração.
 */
export function generateApiKey(): { key: string; prefix: string } {
  const prefix = `${API_KEY_PREFIX}${randomBytes(4).toString("hex")}`;
  const secret = randomBytes(32).toString("base64url");
  return { key: `${prefix}_${secret}`, prefix };
}

export function hashApiKey(key: string): string {
  return sha256Hex(key);
}

export function apiKeyStatus(
  row: Pick<UserApiKey, "revokedAt" | "expiresAt">,
  now: Date = new Date(),
): ApiKeyStatus {
  if (row.revokedAt) return "REVOKED";
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) {
    return "EXPIRED";
  }
  return "ACTIVE";
}

function toApiKeyDTO(row: UserApiKey, now: Date = new Date()): ApiKeyDTO {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    status: apiKeyStatus(row, now),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

/** Chaves do agente, mais novas primeiro (inclui revogadas e expiradas). */
export async function listAgentApiKeys(
  userId: string,
  scope: UserScope,
): Promise<ApiKeyDTO[]> {
  const target = await loadTenantMember(scope, userId);
  assertCanManage(scope, target);
  const rows = await prisma.userApiKey.findMany({
    where: { userId, tenantId: scope.tenantId },
    orderBy: { createdAt: "desc" },
  });
  const now = new Date();
  return rows.map((row) => toApiKeyDTO(row, now));
}

/**
 * Gera uma chave nova para o agente. Devolve o segredo (`key`) UMA vez — a
 * rota responde com `Cache-Control: no-store` e ninguém consegue vê-lo de
 * novo depois.
 */
export async function createAgentApiKey(
  userId: string,
  scope: UserScope,
  input: CreateApiKeyInput,
): Promise<{ key: string; apiKey: ApiKeyDTO }> {
  const { key, prefix } = generateApiKey();
  const now = new Date();
  const expiresAt =
    input.expiresInDays === null
      ? null
      : new Date(now.getTime() + input.expiresInDays * 24 * 60 * 60 * 1000);

  const row = await prisma.$transaction(async (tx) => {
    const target = await loadTenantMember(scope, userId, tx);
    assertCanManage(scope, target);
    if (target.user.kind !== "AI") {
      throw new BadRequestError(
        "Só agentes de IA têm chave de API — pessoas entram pelo login.",
      );
    }
    if (!target.user.active) {
      throw new BadRequestError(
        "Este agente está desativado. Reative-o antes de gerar uma chave.",
      );
    }

    const active = await tx.userApiKey.count({
      where: {
        userId,
        tenantId: scope.tenantId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });
    if (active >= MAX_ACTIVE_KEYS_PER_AGENT) {
      throw new ConflictError(
        `Este agente já tem ${MAX_ACTIVE_KEYS_PER_AGENT} chaves ativas. Revogue uma antes de gerar outra.`,
      );
    }

    return tx.userApiKey.create({
      data: {
        tenantId: scope.tenantId,
        userId,
        name: input.name,
        prefix,
        keyHash: hashApiKey(key),
        expiresAt,
        createdById: scope.actorId,
      },
    });
  });

  await recordActivity({
    tenantId: scope.tenantId,
    userId: scope.actorId,
    type: "API_KEY_CREATED",
    module: "usuarios",
    entity: "User",
    entityId: userId,
    changes: [{ field: "chave", from: null, to: prefix }],
  });

  return { key, apiKey: toApiKeyDTO(row, now) };
}

/** Revoga (definitivo). Idempotente: revogar de novo só devolve o estado. */
export async function revokeAgentApiKey(
  userId: string,
  keyId: string,
  scope: UserScope,
): Promise<ApiKeyDTO> {
  const { row, revokedNow } = await prisma.$transaction(async (tx) => {
    const target = await loadTenantMember(scope, userId, tx);
    assertCanManage(scope, target);
    const existing = await tx.userApiKey.findFirst({
      where: { id: keyId, userId, tenantId: scope.tenantId },
    });
    if (!existing) throw new NotFoundError("Chave não encontrada.");
    if (existing.revokedAt) return { row: existing, revokedNow: false };
    const updated = await tx.userApiKey.update({
      where: { id: keyId },
      data: { revokedAt: new Date(), revokedById: scope.actorId },
    });
    return { row: updated, revokedNow: true };
  });

  if (revokedNow) {
    await recordActivity({
      tenantId: scope.tenantId,
      userId: scope.actorId,
      type: "API_KEY_REVOKED",
      module: "usuarios",
      entity: "User",
      entityId: userId,
      changes: [{ field: "chave", from: row.prefix, to: null }],
    });
  }
  return toApiKeyDTO(row);
}
