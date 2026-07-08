/**
 * POST /api/public/projetos-solar/pagamento — registra/atualiza o pagamento
 * de um projeto de MICROGERAÇÃO (site Ultratech) vinculado ao Project criado
 * pela intake (`/api/public/projetos-solar`). Mesmo padrão servidor-a-
 * servidor: só a Ultratech chama, com o header `x-intake-secret`. Chamado
 * tanto na criação do pagamento (Ultratech → Mercado Pago → aqui) quanto pelo
 * webhook do Mercado Pago (Ultratech re-consulta e repassa o status novo).
 *
 * Sem LEADFORGE_INTAKE_SECRET no ambiente, o endpoint fica DESLIGADO (503).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { upsertSolarProjectPayment } from "@/lib/intake/solar-payment";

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
  projectId: z.string().trim().min(1).max(60),
  externalId: z.string().trim().min(1).max(120),
  status: z.enum(PAYMENT_STATUSES),
  statusDetail: z.string().trim().max(120).optional(),
  amount: z.number().positive().max(1_000_000),
  method: z.string().trim().max(40).optional(),
  payerEmail: z.string().trim().email().max(160).optional(),
  raw: z.unknown().optional(),
});

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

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
    if (req.headers.get("x-intake-secret") !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const rl = rateLimit(`intake-solar-pagamento:${clientIp(req)}`, 30, 60_000);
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

    await upsertSolarProjectPayment(parsed.data);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
