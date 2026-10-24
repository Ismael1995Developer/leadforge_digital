/**
 * POST /api/painel/monitoramento/presenca — batida de presença.
 *
 * Só registra a presença de QUEM ESTÁ CHAMANDO: o corpo não carrega usuário
 * nem dispositivo. O usuário vem da sessão e o dispositivo do cookie httpOnly
 * emitido aqui — um cliente adulterado não consegue marcar presença de
 * terceiro nem inventar sessões.
 *
 * O cliente só bate com a aba visível e depois de interação recente (ver
 * PresenceBeacon). Este handler não confia nisso: o crédito de tempo é
 * calculado no servidor, com teto por batida.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { ensureDeviceId } from "@backend/lib/monitoramento/device";
import {
  endSession,
  recordHeartbeat,
} from "@backend/lib/monitoramento/repository";
import { SPACE_IDS } from "@backend/lib/spaces/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    /** Espaço em que a pessoa está — rótulo do gráfico, nunca autorização. */
    space: z.enum(SPACE_IDS as [string, ...string[]]).optional(),
    /** `true` quando a aba está se despedindo (logout ou fechamento). */
    ending: z.boolean().optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const tenantId = await getCurrentTenantId();
    const deviceId = await ensureDeviceId();
    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
        { status: 400 },
      );
    }

    if (parsed.data.ending) {
      await endSession({ tenantId, userId: user.id, deviceId });
      return NextResponse.json({ ok: true });
    }

    const resultado = await recordHeartbeat({
      tenantId,
      userId: user.id,
      deviceId,
      space: parsed.data.space ?? null,
      userAgent: req.headers.get("user-agent"),
      ip:
        req.headers.get("cf-connecting-ip") ||
        req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
        null,
    });
    return NextResponse.json(resultado);
  } catch (error) {
    return handleApiError(error);
  }
}
