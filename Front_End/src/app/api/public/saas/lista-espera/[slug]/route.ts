/**
 * Lista de espera PÚBLICA (Feature-055.1), sem sessão de propósito.
 *
 * GET  — DTO mínimo da lista (título, texto, aceite, interesses, aberta?).
 *        Nunca devolve vagas, inscritos nem datas internas.
 * POST — inscrição. Honeypot → Turnstile → limite persistente por IP e por
 *        lista → regras. A resposta é IDÊNTICA para e-mail novo e repetido
 *        (nada revela quem já está na lista). Sem dado pessoal em log.
 */

import { NextRequest, NextResponse } from "next/server";
import { getClientIp } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { verifyTurnstile } from "@backend/lib/turnstile";
import {
  getPublicWaitlist,
  subscribeSchema,
  subscribeToWaitlist,
} from "@backend/lib/saas-waitlist/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const UNAVAILABLE =
  "Esta lista não está recebendo inscrições agora. Tente de novo mais tarde.";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const limit = await consumeSharedRateLimit(
    `waitlist-get:${getClientIp(req)}`,
    60,
    60_000,
  );
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Muitas consultas. Tente novamente em instantes." },
      { status: 429, headers: NO_STORE },
    );
  }
  const list = await getPublicWaitlist(prisma, slug);
  if (!list) {
    return NextResponse.json(
      { error: "Não encontrado." },
      { status: 404, headers: NO_STORE },
    );
  }
  return NextResponse.json(list, { headers: NO_STORE });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const ip = getClientIp(req);

  // Limite persistente (sobrevive a restart e soma entre réplicas): por IP e
  // por lista, para um bot trocando de IP também esbarrar no teto da lista.
  const [perIp, perList] = await Promise.all([
    consumeSharedRateLimit(`waitlist-ip:${ip}`, 5, 10 * 60_000),
    consumeSharedRateLimit(
      `waitlist-list:${slug.slice(0, 80)}`,
      300,
      60 * 60_000,
    ),
  ]);
  if (!perIp.ok || !perList.ok) {
    return NextResponse.json(
      { error: "Muitas tentativas. Tente novamente em alguns minutos." },
      { status: 429, headers: NO_STORE },
    );
  }

  const parsed = subscribeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Confira os dados e o aceite, e tente de novo." },
      { status: 400, headers: NO_STORE },
    );
  }
  const data = parsed.data;

  // Honeypot: bot preenche; finge sucesso sem gravar.
  if (data.website || data.fax) {
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }

  // Antes de qualquer consulta ao banco: bot não deve nos custar query.
  if (!(await verifyTurnstile(data.turnstileToken, ip))) {
    return NextResponse.json(
      {
        error:
          "Verificação anti-bot falhou. Recarregue a página e tente de novo.",
      },
      { status: 400, headers: NO_STORE },
    );
  }

  const outcome = await subscribeToWaitlist(prisma, slug, data);
  switch (outcome.kind) {
    case "ok":
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    case "consent_outdated":
      return NextResponse.json(
        { error: "O texto do aceite mudou. Recarregue a página e confirme." },
        { status: 409, headers: NO_STORE },
      );
    case "invalid_interest":
      return NextResponse.json(
        { error: "Escolha uma das opções oferecidas." },
        { status: 400, headers: NO_STORE },
      );
    case "invalid_instagram":
      return NextResponse.json(
        { error: "Confira o Instagram e tente de novo." },
        { status: 400, headers: NO_STORE },
      );
    default:
      return NextResponse.json(
        { error: UNAVAILABLE },
        { status: 409, headers: NO_STORE },
      );
  }
}
