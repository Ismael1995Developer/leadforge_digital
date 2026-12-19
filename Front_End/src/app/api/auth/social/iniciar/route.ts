import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  configuredAppOrigins,
  trustedClientIp,
} from "@backend/lib/public-origin";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import {
  assertSameOriginJson,
  RequestGuardError,
} from "@backend/lib/saas-billing/request-guard";
import {
  SOCIAL_BIND_COOKIE_BASE,
  SOCIAL_NEXT_COOKIE_BASE,
  SOCIAL_TICKET_COOKIE_BASE,
  serializeSocialCookie,
  socialCookieName,
} from "@backend/lib/auth/social/cookies";
import { enabledSocialProviders } from "@backend/lib/auth/social/providers";
import {
  SOCIAL_BIND_TTL_MS,
  newSocialSecret,
} from "@backend/lib/auth/social/ticket";
import { safeNextPath } from "@/app/login/safe-next";

/**
 * Feature-076.4 — começo do login social, antes de sair para o provedor.
 *
 * Grava o cookie de vínculo deste navegador (o ticket do callback fica preso
 * a ele) e, se houver, o destino interno depois do login. A tela chama esta
 * rota e, com `ok`, segue para o `signIn` do Auth.js com o `authjsId`
 * devolvido. Provedor desligado responde 404, igual a um desconhecido.
 *
 * Proteção: corpo JSON, `Origin` conhecida, nada cross-site (mesma régua das
 * rotas de assinatura) e limite por IP.
 */

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };
const bodySchema = z.object({
  provider: z.enum(["google", "microsoft"]),
  next: z.string().max(200).optional(),
});

export async function POST(req: NextRequest) {
  try {
    assertSameOriginJson({
      contentType: req.headers.get("content-type"),
      origin: req.headers.get("origin"),
      secFetchSite: req.headers.get("sec-fetch-site"),
      allowedOrigins: configuredAppOrigins(),
      allowLoopback: process.env.NODE_ENV !== "production",
    });
  } catch (error) {
    if (error instanceof RequestGuardError) {
      return NextResponse.json(
        { error: "Requisição recusada." },
        { status: 403, headers: NO_STORE },
      );
    }
    throw error;
  }

  const ip = trustedClientIp(req);
  if (
    ip !== "direct" &&
    !(await consumeSharedRateLimit(`social-start-ip:${ip}`, 20, 15 * 60 * 1000))
      .ok
  ) {
    return NextResponse.json(
      { error: "Muitas tentativas. Aguarde alguns minutos." },
      { status: 429, headers: NO_STORE },
    );
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Pedido inválido." },
      { status: 400, headers: NO_STORE },
    );
  }
  const enabled = enabledSocialProviders(process.env).find(
    (p) => p.definition.key === parsed.data.provider,
  );
  if (!enabled) {
    return NextResponse.json(
      { error: "Indisponível." },
      { status: 404, headers: NO_STORE },
    );
  }

  const res = NextResponse.json(
    { ok: true, authjsId: enabled.definition.authjsId },
    { headers: NO_STORE },
  );
  const next = safeNextPath(parsed.data.next);
  const cookies = [
    serializeSocialCookie(
      socialCookieName(SOCIAL_BIND_COOKIE_BASE),
      newSocialSecret(),
      SOCIAL_BIND_TTL_MS / 1000,
    ),
    // Um ticket velho de outra tentativa não serve para esta.
    serializeSocialCookie(socialCookieName(SOCIAL_TICKET_COOKIE_BASE), "", 0),
    next
      ? serializeSocialCookie(
          socialCookieName(SOCIAL_NEXT_COOKIE_BASE),
          next,
          SOCIAL_BIND_TTL_MS / 1000,
        )
      : serializeSocialCookie(socialCookieName(SOCIAL_NEXT_COOKIE_BASE), "", 0),
  ];
  for (const cookie of cookies) res.headers.append("set-cookie", cookie);
  return res;
}
