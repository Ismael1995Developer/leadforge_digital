/**
 * Inscrição de máquina na lista de espera (landing do LegisPro).
 *
 * O formulário público da LeadForge continua em
 * `/api/public/saas/lista-espera/[slug]`. Esta rota existe para o LegisPro
 * gravar nome, e-mail e Instagram depois de validar o anti-bot no domínio
 * dele. Autenticada por `x-platform-secret`. Não registra dado pessoal em log.
 * A resposta de sucesso é a mesma para e-mail novo e repetido.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { platformSecretValid } from "@backend/lib/saas-legispro-bridge/platform-auth";
import {
  SLUG_PATTERN,
  subscribeSchema,
  subscribeToWaitlist,
} from "@backend/lib/saas-waitlist/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const UNAVAILABLE =
  "Esta lista não está recebendo inscrições agora. Tente de novo mais tarde.";

export async function POST(req: NextRequest) {
  if (!platformSecretValid(req.headers.get("x-platform-secret"))) {
    return NextResponse.json(
      { error: "não autorizado" },
      { status: 401, headers: NO_STORE },
    );
  }

  const body = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const slug = typeof body?.slug === "string" ? body.slug : "";
  if (!SLUG_PATTERN.test(slug) || slug.length > 80) {
    return NextResponse.json(
      { error: UNAVAILABLE },
      { status: 409, headers: NO_STORE },
    );
  }

  const limited = await consumeSharedRateLimit(
    `legispro-waitlist:${slug}`,
    300,
    60 * 60_000,
  );
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Muitas tentativas. Tente novamente em alguns minutos." },
      { status: 429, headers: NO_STORE },
    );
  }

  const parsed = subscribeSchema.safeParse({
    name: body?.name,
    email: body?.email,
    instagram: body?.instagram,
    interest: body?.interest,
    consent: body?.consent,
    consentVersion: body?.consentVersion,
    website: body?.website,
    fax: body?.fax,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Confira os dados e o aceite, e tente de novo." },
      { status: 400, headers: NO_STORE },
    );
  }
  if (parsed.data.website || parsed.data.fax) {
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }

  const outcome = await subscribeToWaitlist(prisma, slug, parsed.data);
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
