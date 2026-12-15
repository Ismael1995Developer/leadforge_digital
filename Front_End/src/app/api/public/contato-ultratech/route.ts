/**
 * POST /api/public/contato-ultratech — formulário de CONTATO da home do site
 * da Ultratech (seção #contato). NÃO é chamado direto pelo navegador: o
 * backend da Ultratech (rota /api/contact) repassa aqui servidor-a-servidor
 * com o header `x-intake-secret` — mesmo molde de /api/public/servicos-ultratech.
 *
 * Grava no espaço `solar` (Client LEAD + Project no fluxo do serviço; ver
 * lib/intake/contato-ultratech.ts) e avisa a Ultratech e o cliente por e-mail,
 * sempre best-effort. A origem é fixa no servidor. Sem Meta CAPI (o pixel é da
 * LeadForge e o visitante veio de outro site).
 *
 * Sem LEADFORGE_INTAKE_SECRET no ambiente, o endpoint fica DESLIGADO (503).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, handleApiError } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { sendEmail } from "@backend/lib/email/sender";
import {
  createContatoUltratechIntake,
  type ContatoUltratechInput,
} from "@backend/lib/intake/contato-ultratech";
import {
  contatoClientConfirmationEmail,
  contatoUltratechNotificationEmail,
} from "@backend/lib/intake/contato-emails";
import { secretMatches } from "@backend/lib/security/timing-safe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ULTRATECH_EMAIL =
  process.env.ULTRATECH_NOTIFY_EMAIL || "ultratechsistemas@gmail.com";

/** Campo curto: obrigatório, uma linha só, com teto de tamanho. */
const curto = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\r\n]*$/);

const opcionalCurto = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\r\n]*$/)
    .optional();

// Limites iguais aos que o site da Ultratech já corta antes de enviar.
const contatoSchema = z.object({
  empresa: curto(200),
  responsavel: curto(200),
  cargo: curto(200),
  telefone: curto(30),
  email: z.string().trim().email().max(160),
  cpfCnpj: curto(30),
  cidade: curto(200),
  estado: curto(40),
  tipoCliente: curto(200),
  tipoServico: curto(200),
  potencia: opcionalCurto(30),
  concessionaria: opcionalCurto(200),
  descricaoProjeto: z.string().trim().min(1).max(5000),
  lgpd: z.literal(true),
});

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.LEADFORGE_INTAKE_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Entrada de contatos desativada (segredo não configurado)." },
        { status: 503 },
      );
    }
    if (!secretMatches(req.headers.get("x-intake-secret"), secret)) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const rl = rateLimit(
      `intake-contato-ultratech:${getClientIp(req)}`,
      20,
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

    const body: unknown = await req.json().catch(() => null);

    // Honeypot — bot preencheu o campo escondido: responde OK sem gravar nada
    // (antes da validação, para o bot não aprender nada com um 400).
    const honeypot =
      body && typeof body === "object"
        ? (body as Record<string, unknown>).website
        : undefined;
    if (typeof honeypot === "string" && honeypot.trim() !== "") {
      return NextResponse.json({ ok: true });
    }

    const parsed = contatoSchema.safeParse(body);
    if (!parsed.success) {
      // Mensagem genérica: nenhum detalhe interno de validação sai daqui.
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    }

    const input = parsed.data as ContatoUltratechInput;
    const receivedAt = new Date();
    const result = await createContatoUltratechIntake(input, receivedAt);

    // E-mails (não falham o contato se o SMTP estiver fora). Cada envio
    // roda dentro de uma função assíncrona: nem um erro síncrono escapa.
    void Promise.allSettled([
      (async () =>
        sendEmail({
          to: input.email,
          subject: "Contato recebido — Ultratech Sistemas",
          html: contatoClientConfirmationEmail(input, result),
          senderProfile: "CONTACT",
        }))(),
      (async () =>
        sendEmail({
          to: ULTRATECH_EMAIL,
          replyTo: input.email,
          subject: `Novo contato pelo site — ${input.empresa.slice(0, 120)}`,
          html: contatoUltratechNotificationEmail(input, result, receivedAt),
          senderProfile: "SUPPORT",
        }))(),
    ]);

    // Sem ids nem dados do cliente na resposta para a Ultratech.
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
