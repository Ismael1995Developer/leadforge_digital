/**
 * Alerta operacional para evento técnico CRITICAL.
 *
 * `TechnicalLogEvent` é o HISTÓRICO e continua sendo gravado por `logger.ts`;
 * isto só acrescenta o aviso, pelo mecanismo que já existe (Central de
 * Notificações — o sino do painel). Quem recebe: os DONOS ativos do tenant do
 * evento (pessoas, nunca agente de IA). E-mail e Telegram não entram aqui: seus
 * despachos são por tipo de evento e pedem opt-in do usuário; ligá-los a
 * CRITICAL é uma decisão à parte.
 *
 * Garantias:
 *  - nunca lança e nunca registra CRITICAL de novo (sem laço de log);
 *  - o aviso leva só escopo, ação e o `requestId` do log — NUNCA o texto livre
 *    da mensagem (o sanitizador cobre padrões conhecidos, não prosa), nem
 *    metadata, stack, payload, token, e-mail ou telefone; o detalhe fica no
 *    log técnico (Configurações → Observabilidade, restrito ao Master);
 *  - tempestade do mesmo erro vira UM aviso por destinatário por janela
 *    (`dedupKey` único no banco; o mapa em memória só poupa consultas);
 *  - tenant e espaço vêm do próprio evento (sem tenant, o padrão da
 *    instalação); o aviso só chega a quem é dono daquele tenant.
 */

import { prisma } from "@backend/lib/prisma";
import { createNotificationsIdempotent } from "@backend/lib/notificacoes/repository";
import { DEFAULT_SPACE, isSpaceId } from "@backend/lib/spaces/config";
import { getDefaultTenantId } from "@backend/lib/tenant/default";

export const CRITICAL_ALERT_TYPE = "system.critical";
/** Um aviso por (tenant, escopo, ação, destinatário) por janela. */
export const CRITICAL_ALERT_WINDOW_MS = 60 * 60 * 1000;

const recentlyHandled = new Map<string, number>();
const MEMO_MAX = 500;

export interface CriticalAlertInput {
  scope: string;
  action?: string;
  /** Id da requisição/evento no log técnico — referência para achar o detalhe. */
  requestId?: string;
  tenantId?: string;
  space?: string;
}

/** Chave da janela: determinística, sem dado do evento além de escopo e ação. */
export function criticalAlertBucketKey(
  input: Pick<CriticalAlertInput, "scope" | "action">,
  tenantId: string,
  space: string,
  nowMs: number,
): string {
  const bucket = Math.floor(nowMs / CRITICAL_ALERT_WINDOW_MS);
  const what = `${input.scope}:${input.action ?? "-"}`;
  return `critical:${tenantId}:${space}:${what}:${bucket}`;
}

export async function alertOnCritical(
  input: CriticalAlertInput,
  nowMs: number = Date.now(),
): Promise<void> {
  let handledKey: string | undefined;
  try {
    const tenantId = input.tenantId || getDefaultTenantId();
    const space = isSpaceId(input.space) ? input.space : DEFAULT_SPACE;
    const key = criticalAlertBucketKey(input, tenantId, space, nowMs);

    // Mesma ocorrência já tratada nesta instância: não gasta nem a consulta.
    if (recentlyHandled.has(key)) return;
    if (recentlyHandled.size >= MEMO_MAX) {
      for (const [k] of recentlyHandled) {
        recentlyHandled.delete(k);
        if (recentlyHandled.size < MEMO_MAX / 2) break;
      }
    }
    recentlyHandled.set(key, nowMs);
    handledKey = key;

    const owners = await prisma.tenantMembership.findMany({
      where: {
        tenantId,
        role: "owner",
        active: true,
        tenant: { active: true },
        user: { active: true, kind: "HUMAN" },
      },
      select: { userId: true },
    });
    if (owners.length === 0) return;

    const what = input.action
      ? `${input.scope} · ${input.action}`
      : input.scope;
    const detail =
      "Um evento crítico foi registrado no log técnico." +
      (input.requestId ? ` Referência: ${input.requestId}.` : "");
    await createNotificationsIdempotent(
      prisma,
      owners.map((o) => ({
        tenantId,
        space,
        userId: o.userId,
        type: CRITICAL_ALERT_TYPE,
        title: `Falha crítica: ${what}`,
        message: detail,
        // Uma chave por destinatário: o índice único é (tenantId, dedupKey).
        dedupKey: `${key}:${o.userId}`,
      })),
    );
  } catch (err) {
    // Falhou: a próxima ocorrência pode tentar de novo.
    if (handledKey) recentlyHandled.delete(handledKey);
    // Alerta é best-effort; o log técnico já foi gravado. Sem logCritical aqui.
    console.error("[observability] falha ao alertar CRITICAL:", err);
  }
}

/** Só testes: esquece a memória de janelas. */
export function resetCriticalAlertMemoForTest(): void {
  recentlyHandled.clear();
}
