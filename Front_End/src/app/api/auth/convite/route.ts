import { NextRequest, NextResponse } from "next/server";

import { BadRequestError, ConflictError } from "@backend/lib/api-errors";
import { checkBirthDate } from "@backend/lib/saas-signup/age";
import { trustedClientIp } from "@backend/lib/public-origin";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import {
  acceptMemberInvite,
  INVITE_INVALID_MESSAGE,
  previewMemberInvite,
} from "@backend/lib/saas-team/invite";
import {
  acceptBodySchema,
  previewQuerySchema,
} from "@backend/lib/saas-team/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RATE_MESSAGE = "Muitas tentativas. Aguarde um pouco e tente de novo.";

async function limited(req: NextRequest, kind: string, max: number) {
  const ip = trustedClientIp(req);
  return !(
    await consumeSharedRateLimit(`convite-${kind}:${ip}`, max, 15 * 60 * 1000)
  ).ok;
}

/** GET /api/auth/convite?token= — dados mínimos para a página do convite. */
export async function GET(req: NextRequest) {
  if (await limited(req, "ver", 30)) {
    return NextResponse.json({ error: RATE_MESSAGE }, { status: 429 });
  }
  const parsed = previewQuerySchema.safeParse({
    token: req.nextUrl.searchParams.get("token") ?? "",
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: INVITE_INVALID_MESSAGE },
      { status: 404 },
    );
  }
  try {
    return NextResponse.json(await previewMemberInvite(parsed.data.token));
  } catch {
    return NextResponse.json(
      { error: INVITE_INVALID_MESSAGE },
      { status: 404 },
    );
  }
}

/** POST /api/auth/convite — aceita o convite e cria a conta. */
export async function POST(req: NextRequest) {
  if (await limited(req, "aceitar", 10)) {
    return NextResponse.json({ error: RATE_MESSAGE }, { status: 429 });
  }
  const body = await req.json().catch(() => null);
  const parsed = acceptBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Revise os dados." },
      { status: 400 },
    );
  }
  // Feature-049: menor de 18 nunca cria conta (o schema já recusou; aqui sai
  // a data canônica com o mesmo relógio). Feature-074: sem data, o aceite
  // confere se a organização dispensa (só LegisPro).
  const now = new Date();
  const age =
    parsed.data.birthDate === undefined
      ? null
      : checkBirthDate(parsed.data.birthDate, now);
  if (age && !age.ok) {
    return NextResponse.json({ error: age.message }, { status: 400 });
  }
  try {
    const { email } = await acceptMemberInvite({
      token: parsed.data.token,
      name: parsed.data.name,
      password: parsed.data.password,
      adult: { birthDate: age?.birthDate ?? null },
      now,
    });
    return NextResponse.json({ ok: true, email }, { status: 201 });
  } catch (e) {
    if (e instanceof BadRequestError || e instanceof ConflictError) {
      return NextResponse.json({ error: e.message }, { status: 409 });
    }
    // PlanLimitError e afins também são ConflictError/Forbidden: mensagem própria.
    const message = e instanceof Error ? e.message : "";
    if (/plano|limite|assento/i.test(message)) {
      return NextResponse.json({ error: message }, { status: 409 });
    }
    return NextResponse.json(
      { error: "Não foi possível aceitar o convite." },
      { status: 500 },
    );
  }
}
