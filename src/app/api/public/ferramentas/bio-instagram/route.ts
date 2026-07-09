/**
 * POST /api/public/ferramentas/bio-instagram — gera as bios via IA e
 * devolve só uma prévia mascarada (o resultado completo fica no banco até o
 * desbloqueio). Cota de 3 gerações grátis por visitante (`visitorToken`);
 * esgotada a cota e sem créditos pagos, responde 402 com o preço do próximo
 * pacote de créditos em vez de chamar a IA. Público (sem auth): honeypot +
 * rate limit por IP. Sem ANTHROPIC_API_KEY configurada, responde 503.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { configured as aiConfigured } from "@/lib/bio-ai/client";
import { generateBioSchema } from "@/lib/bio-instagram/validation";
import { createGeneration } from "@/lib/bio-instagram/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export async function POST(req: NextRequest) {
  try {
    if (!aiConfigured()) {
      return NextResponse.json(
        { error: "Ferramenta indisponível no momento." },
        { status: 503 },
      );
    }

    const rl = rateLimit(`bio-instagram:${clientIp(req)}`, 8, 60_000);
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
      return NextResponse.json({
        status: "generated",
        token: "",
        previewLines: [],
      });
    }

    let result;
    try {
      result = await createGeneration({
        visitorToken: data.visitorToken,
        handle: data.handle || undefined,
        activity: data.activity,
        audience: data.audience || undefined,
        goal: data.goal,
        style: data.style,
      });
    } catch {
      return NextResponse.json(
        {
          error:
            "Não conseguimos gerar sua bio agora. Tente novamente em instantes.",
        },
        { status: 502 },
      );
    }

    if (result.status === "limit_reached") {
      return NextResponse.json(
        {
          error: "Você já usou suas gerações grátis.",
          limitReached: true,
          nextPrice: result.nextPrice,
        },
        { status: 402 },
      );
    }

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
