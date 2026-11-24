/**
 * Descadastro PÚBLICO da lista de espera (Feature-055.2). Mesmas proteções da
 * inscrição (limite persistente, honeypot, Turnstile antes do banco) e a
 * resposta é sempre a mesma: nada revela se o e-mail estava na lista.
 */

import { NextRequest, NextResponse } from "next/server";
import { getClientIp } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { verifyTurnstile } from "@backend/lib/turnstile";
import {
  unsubscribeFromWaitlist,
  unsubscribeSchema,
} from "@backend/lib/saas-waitlist/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const ip = getClientIp(req);
  const limit = await consumeSharedRateLimit(
    `waitlist-unsub:${ip}`,
    5,
    10 * 60_000,
  );
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Muitas tentativas. Tente novamente em alguns minutos." },
      { status: 429, headers: NO_STORE },
    );
  }
  const parsed = unsubscribeSchema.safeParse(
    await req.json().catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Confira o e-mail e tente de novo." },
      { status: 400, headers: NO_STORE },
    );
  }
  const data = parsed.data;
  if (data.website || data.fax) {
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }
  if (!(await verifyTurnstile(data.turnstileToken, ip))) {
    return NextResponse.json(
      {
        error:
          "Verificação anti-bot falhou. Recarregue a página e tente de novo.",
      },
      { status: 400, headers: NO_STORE },
    );
  }
  await unsubscribeFromWaitlist(prisma, slug, data.email);
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
