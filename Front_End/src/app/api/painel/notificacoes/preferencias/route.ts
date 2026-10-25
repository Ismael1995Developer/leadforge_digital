/**
 * Preferências de notificação do sino — do PRÓPRIO usuário autenticado.
 *
 * GET  → categorias disponíveis com o valor efetivo (default aplicado).
 * PUT  → { type, enabled } liga/desliga UMA categoria.
 *
 * Usuário e tenant vêm do servidor (`requireSessionAuth` +
 * `resolveNotificationTenantId`, que prova o tenant no banco), NUNCA do corpo
 * ou da query: não existe parâmetro para escolher de quem é a preferência.
 * Corpo estrito e `type` dentro da allowlist de categorias — `system.critical`
 * e qualquer tipo desconhecido são recusados. Chave de API de agente não passa
 * (agente não recebe notificação).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  isNotificationCategoryKey,
  listNotificationPreferences,
  setNotificationPreference,
} from "@backend/lib/notificacoes/preferences";
import { resolveNotificationTenantId } from "@backend/lib/notificacoes/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    type: z
      .string()
      .refine(isNotificationCategoryKey, "Tipo de notificação desconhecido."),
    enabled: z.boolean(),
  })
  .strict();

export async function GET() {
  try {
    const user = await requireSessionAuth();
    const tenantId = await resolveNotificationTenantId(user);
    const preferences = await listNotificationPreferences(tenantId, user.id);
    return NextResponse.json({ preferences });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await requireSessionAuth();
    const tenantId = await resolveNotificationTenantId(user);
    const body = bodySchema.parse(await req.json().catch(() => null));
    await setNotificationPreference(tenantId, user.id, body.type, body.enabled);
    const preferences = await listNotificationPreferences(tenantId, user.id);
    return NextResponse.json({ preferences });
  } catch (error) {
    return handleApiError(error);
  }
}
