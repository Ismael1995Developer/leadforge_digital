/**
 * POST /api/public/planos-ultratech — assinatura de plano (Ultra/Power/
 * UltraPower) vinda da seção "Planos" do site Ultratech. NÃO é chamado direto
 * pelo navegador: o backend da Ultratech (rota /api/assinar-plano) repassa
 * aqui servidor-a-servidor com o header `x-intake-secret`. Cria/reaproveita
 * o Client no espaço `solar` (sem Project — diferente da intake de projeto de
 * microgeração). Sem e-mail aqui: o e-mail de confirmação só sai quando o
 * pagamento é aprovado (ver /planos-ultratech/pagamento).
 *
 * Sem LEADFORGE_INTAKE_SECRET no ambiente, o endpoint fica DESLIGADO (503).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import {
  createSolarPlanSignup,
  type SolarPlanoInput,
} from "@/lib/intake/solar-plano";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  nome: z.string().trim().min(2, "Informe o nome").max(160),
  personType: z.enum(["PF", "CNPJ"]).optional(),
  documento: z.string().trim().max(40).optional(),
  whatsapp: z.string().trim().min(8, "WhatsApp inválido").max(40),
  email: z.string().trim().email("E-mail inválido").max(160),
  cep: z.string().trim().max(20).optional(),
  endereco: z.string().trim().max(200).optional(),
  numero: z.string().trim().max(20).optional(),
  bairro: z.string().trim().max(120).optional(),
  cidade: z.string().trim().max(120).optional(),
  uf: z.string().trim().max(4).optional(),
  plano: z.enum(["Ultra", "Power", "UltraPower"]),
  ciclo: z.enum(["mensal", "anual"]),
  valor: z.number().positive().max(1_000_000).optional(),
  // honeypot — se vier preenchido, descarta silenciosamente.
  website: z.string().max(0).optional().or(z.literal("")),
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
        { error: "Assinatura de plano desativada (segredo não configurado)." },
        { status: 503 },
      );
    }
    if (req.headers.get("x-intake-secret") !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const rl = rateLimit(`intake-solar-plano:${clientIp(req)}`, 20, 60_000);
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
    if (parsed.data.website) {
      return NextResponse.json({ ok: true });
    }

    const { website, ...input } = parsed.data;
    void website;

    const result = await createSolarPlanSignup(input as SolarPlanoInput);

    return NextResponse.json({ ok: true, clientId: result.clientId });
  } catch (error) {
    return handleApiError(error);
  }
}
