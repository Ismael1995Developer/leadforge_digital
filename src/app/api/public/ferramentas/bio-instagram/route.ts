/**
 * POST /api/public/ferramentas/bio-instagram — com créditos disponíveis,
 * gera a bio real via IA (consome 1 crédito). Sem créditos, devolve um
 * exemplo genérico curado por nicho (sem IA, sem custo) + o preço do
 * próximo pacote (ver bio-instagram/repository.ts createGeneration).
 * Público (sem auth): honeypot + Turnstile (se configurado) + rate limit por
 * IP. Sem ANTHROPIC_API_KEY configurada, responde 503 apenas quando for
 * realmente gerar via IA (créditos disponíveis) — o exemplo funciona sempre.
 */

import { NextRequest, NextResponse } from "next/server";
import { getClientIp, handleApiError } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { verifyTurnstile } from "@backend/lib/turnstile";
import { generateBioSchema } from "@backend/lib/bio-instagram/validation";
import { createGeneration } from "@backend/lib/bio-instagram/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = rateLimit(`bio-instagram:${ip}`, 8, 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde um momento." },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        },
      );
    }

    const body = await req.json().catch(() => ({}));
    const data = generateBioSchema.parse(body);

    if (data.website) {
      return NextResponse.json(
        { error: "Não foi possível processar sua solicitação." },
        { status: 400 },
      );
    }

    const humanOk = await verifyTurnstile(data.turnstileToken, ip);
    if (!humanOk) {
      return NextResponse.json(
        { error: "Verificação anti-bot falhou. Tente novamente." },
        { status: 400 },
      );
    }

    const result = await createGeneration({
      visitorToken: data.visitorToken,
      niche: data.niche,
      handle: data.handle || undefined,
      activity: data.activity,
      audience: data.audience || undefined,
      goal: data.goal,
      style: data.style,
    });

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
