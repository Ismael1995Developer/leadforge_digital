/**
 * POST /api/public/planos-ultratech/pagamento — registra/atualiza o
 * pagamento de uma assinatura de plano (site Ultratech) vinculado ao Client
 * criado por /api/public/planos-ultratech. Mesmo padrão servidor-a-servidor
 * dos endpoints irmãos (`x-intake-secret`). Chamado tanto na criação do
 * pagamento quanto pelo webhook do Mercado Pago (Ultratech re-consulta e
 * repassa o status novo). O e-mail de confirmação só sai na transição pra
 * "approved" (ver lib/intake/solar-plano-payment.ts).
 *
 * Sem LEADFORGE_INTAKE_SECRET no ambiente, o endpoint fica DESLIGADO (503).
 *
 * @deprecated Repasse do checkout ANTIGO do site da Ultratech (Mercado Pago da
 * própria Ultratech). O pagamento passou para o checkout hospedado da
 * LeadForge (lib/intake/ultratech-checkout.ts). Fica só para a versão da
 * Ultratech que está no ar continuar funcionando até o deploy da nova;
 * remover num PR futuro, depois que a Ultratech nova estiver publicada.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, handleApiError } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { upsertSolarPlanPayment } from "@backend/lib/intake/solar-plano-payment";
import { secretMatches } from "@backend/lib/security/timing-safe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAYMENT_STATUSES = [
  "pending",
  "approved",
  "authorized",
  "in_process",
  "in_mediation",
  "rejected",
  "cancelled",
  "refunded",
  "charged_back",
] as const;

const schema = z.object({
  clientId: z.string().trim().min(1).max(60),
  externalId: z.string().trim().min(1).max(120),
  status: z.enum(PAYMENT_STATUSES),
  statusDetail: z.string().trim().max(120).optional(),
  amount: z.number().positive().max(1_000_000),
  method: z.string().trim().max(40).optional(),
  payerEmail: z.string().trim().email().max(160).optional(),
  raw: z.unknown().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.LEADFORGE_INTAKE_SECRET;
    if (!secret) {
      return NextResponse.json(
        {
          error: "Registro de pagamento desativado (segredo não configurado).",
        },
        { status: 503 },
      );
    }
    if (!secretMatches(req.headers.get("x-intake-secret"), secret)) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const rl = rateLimit(
      `intake-solar-plano-pagamento:${getClientIp(req)}`,
      30,
      60_000,
    );
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Muitas solicitações. Tente novamente em instantes." },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        },
      );
    }

    const body = await req.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    await upsertSolarPlanPayment(parsed.data);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
