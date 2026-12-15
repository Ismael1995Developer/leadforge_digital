/**
 * POST /api/public/servicos-ultratech — entrada de LEAD de serviço de
 * engenharia elétrica (Termografia, Aterramento, SPDA, Laudos, Projetos
 * Elétricos Industriais) vinda do site da Ultratech. NÃO é chamado direto
 * pelo navegador: o backend da Ultratech (rota /api/solicitar-servico)
 * repassa aqui servidor-a-servidor com o header `x-intake-secret` — mesmo
 * padrão de /api/public/projetos-solar, mas sem calculadora de preço, sem
 * checkout e sem upload de anexo (só dados básicos de contato).
 *
 * Sem LEADFORGE_INTAKE_SECRET no ambiente, o endpoint fica DESLIGADO (503).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, handleApiError } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { sendEmail } from "@backend/lib/email/sender";
import {
  createServicoEletricoIntake,
  type ServicoIntakeInput,
} from "@backend/lib/intake/servico-eletrico";
import {
  servicoClientConfirmationEmail,
  servicoUltratechNotificationEmail,
} from "@backend/lib/intake/servico-emails";
import { secretMatches } from "@backend/lib/security/timing-safe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ULTRATECH_EMAIL =
  process.env.ULTRATECH_NOTIFY_EMAIL || "ultratechsistemas@gmail.com";

const intakeSchema = z.object({
  nome: z.string().trim().min(2, "Informe o nome").max(160),
  clientType: z.enum(["integrador", "cliente-final", "instalador"]).optional(),
  whatsapp: z.string().trim().min(8, "WhatsApp inválido").max(40),
  email: z.string().trim().email("E-mail inválido").max(160),
  servicoId: z.string().trim().min(1).max(60),
  servico: z.string().trim().min(1).max(160),
  mensagem: z.string().trim().max(2000).optional(),
  // honeypot — bots preenchem; se vier, descarta silenciosamente.
  website: z.string().max(0).optional().or(z.literal("")),
});

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.LEADFORGE_INTAKE_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Entrada de leads desativada (segredo não configurado)." },
        { status: 503 },
      );
    }
    if (!secretMatches(req.headers.get("x-intake-secret"), secret)) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const rl = rateLimit(`intake-servico:${getClientIp(req)}`, 20, 60_000);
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
    const parsed = intakeSchema.safeParse(body);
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

    const result = await createServicoEletricoIntake(
      input as ServicoIntakeInput,
    );

    const inp = input as ServicoIntakeInput;
    Promise.allSettled([
      sendEmail({
        to: inp.email,
        subject: `Solicitação de ${result.servicoLabel} recebida — Ultratech Sistemas`,
        html: servicoClientConfirmationEmail(inp, result),
        senderProfile: "CONTACT",
      }),
      sendEmail({
        to: ULTRATECH_EMAIL,
        replyTo: inp.email,
        subject: `Novo lead de ${result.servicoLabel} — ${inp.nome}`,
        html: servicoUltratechNotificationEmail(inp, result),
        senderProfile: "SUPPORT",
      }),
    ]).catch(() => {});

    return NextResponse.json({ ok: true, projectId: result.projectId });
  } catch (error) {
    return handleApiError(error);
  }
}
