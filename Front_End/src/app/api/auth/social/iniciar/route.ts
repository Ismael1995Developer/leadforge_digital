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
  SOCIAL_ACCOUNT_COOKIE_BASE,
  SOCIAL_BIND_COOKIE_BASE,
  SOCIAL_NEXT_COOKIE_BASE,
  SOCIAL_SIGNUP_COOKIE_BASE,
  SOCIAL_TICKET_COOKIE_BASE,
  serializeSocialCookie,
  socialCookieName,
} from "@backend/lib/auth/social/cookies";
import { enabledSocialProviders } from "@backend/lib/auth/social/providers";
import {
  SOCIAL_BIND_TTL_MS,
  newSocialSecret,
} from "@backend/lib/auth/social/ticket";
import {
  buildSocialSignupContext,
  signSocialSignupContext,
} from "@backend/lib/auth/social/signup-context";
import { publicSignupEnabled } from "@backend/lib/saas-signup/access";
import { resolveSignupProduct } from "@backend/lib/saas-signup/products";
import {
  REFERRAL_COOKIE,
  resolveSignupRef,
} from "@backend/lib/saas-referral/cookie";
import { safeNextPath } from "@/app/login/safe-next";

/**
 * Feature-076.4 — começo do login social, antes de sair para o provedor.
 *
 * Grava o cookie de vínculo deste navegador (o ticket do callback fica preso
 * a ele) e, se houver, o destino interno depois do login. A tela chama esta
 * rota e, com `ok`, segue para o `signIn` do Auth.js com o `authjsId`
 * devolvido. Provedor desligado responde 404, igual a um desconhecido.
 *
 * Feature-076.5: com `cadastro`, grava também o contexto do cadastro
 * (produto, intenção, indicação) assinado e preso ao vínculo deste navegador.
 * Contexto fora da lista fechada, ou cadastro público desligado, responde 404.
 * Sem `cadastro`, o cookie de contexto é apagado: começo de login nunca cria
 * conta.
 *
 * Proteção: corpo JSON, `Origin` conhecida, nada cross-site (mesma régua das
 * rotas de assinatura) e limite por IP.
 */

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };
const bodySchema = z
  .object({
    provider: z.enum(["google", "microsoft"]),
    next: z.string().max(200).optional(),
    /**
     * Feature-076.5: começo pelo cadastro (hoje só o teste da 074). Sem isto
     * é login: identidade sem conta NUNCA vira cadastro.
     */
    cadastro: z
      .object({
        produto: z.string().max(40),
        intencao: z.literal("teste"),
        ref: z.string().max(40).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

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

  const binding = newSocialSecret();
  let signupCookie = serializeSocialCookie(
    socialCookieName(SOCIAL_SIGNUP_COOKIE_BASE),
    "",
    0,
  );
  if (parsed.data.cadastro) {
    const product = resolveSignupProduct(parsed.data.cadastro.produto);
    const context =
      publicSignupEnabled() && product.ok
        ? buildSocialSignupContext({
            productKey: product.productKey,
            intent: "trial",
            // Como no cadastro com senha: o link vale mais que o cookie.
            ref: resolveSignupRef(
              parsed.data.cadastro.ref,
              req.cookies.get(REFERRAL_COOKIE)?.value,
            ),
          })
        : null;
    const signed = context ? signSocialSignupContext(context, binding) : null;
    if (!signed) {
      return NextResponse.json(
        { error: "Indisponível." },
        { status: 404, headers: NO_STORE },
      );
    }
    signupCookie = serializeSocialCookie(
      socialCookieName(SOCIAL_SIGNUP_COOKIE_BASE),
      signed,
      SOCIAL_BIND_TTL_MS / 1000,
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
      binding,
      SOCIAL_BIND_TTL_MS / 1000,
    ),
    // Contexto do cadastro deste começo, ou apagado (começo de login).
    signupCookie,
    // Um ticket velho de outra tentativa não serve para esta.
    serializeSocialCookie(socialCookieName(SOCIAL_TICKET_COOKIE_BASE), "", 0),
    // Feature-076.6: intenção de conta velha não sequestra este começo.
    serializeSocialCookie(socialCookieName(SOCIAL_ACCOUNT_COOKIE_BASE), "", 0),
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
