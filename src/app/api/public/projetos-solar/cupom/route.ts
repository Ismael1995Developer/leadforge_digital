/**
 * POST /api/public/projetos-solar/cupom — valida um cupom de desconto pro
 * checkout do site Ultratech (tabela de preços). Mesmo padrão servidor-a-
 * servidor dos endpoints irmãos: só a Ultratech chama, com o header
 * `x-intake-secret` — nunca o navegador direto (evita CORS e expor o
 * segredo). Só CONSULTA (não incrementa uso — isso acontece na intake,
 * quando o projeto é de fato enviado, ver lib/intake/solar-project.ts).
 *
 * Sem LEADFORGE_INTAKE_SECRET no ambiente, o endpoint fica DESLIGADO (503).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { validateCouponForCheckout } from "@/lib/cupons/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SPACE = "solar";

const schema = z.object({
  code: z.string().trim().min(1).max(30),
  amount: z.number().nonnegative().max(1_000_000),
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
        { error: "Validação de cupom desativada (segredo não configurado)." },
        { status: 503 },
      );
    }
    if (req.headers.get("x-intake-secret") !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const rl = rateLimit(`intake-solar-cupom:${clientIp(req)}`, 20, 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde alguns segundos." },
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

    const result = await validateCouponForCheckout(
      SPACE,
      parsed.data.code,
      parsed.data.amount,
    );
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
