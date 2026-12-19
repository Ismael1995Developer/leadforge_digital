import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { handleApiError } from "@backend/lib/api";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import {
  SOCIAL_ACCOUNT_PROOF_MESSAGE,
  verifyAccountProof,
} from "@backend/lib/auth/social/account";
import {
  ACCOUNT_NO_STORE,
  refuseCrossSiteAccountRequest,
} from "@/app/api/painel/conta/account-http";
import {
  signSocialAccountIntent,
  socialAccountReturnPath,
} from "@backend/lib/auth/social/account-intent";
import {
  SOCIAL_ACCOUNT_COOKIE_BASE,
  SOCIAL_BIND_COOKIE_BASE,
  SOCIAL_NEXT_COOKIE_BASE,
  SOCIAL_SIGNUP_COOKIE_BASE,
  SOCIAL_TICKET_COOKIE_BASE,
  serializeSocialCookie,
  socialCookieName,
} from "@backend/lib/auth/social/cookies";
import { loadSocialAccount } from "@backend/lib/auth/social/flow";
import { enabledSocialProviders } from "@backend/lib/auth/social/providers";
import { socialIneligibility } from "@backend/lib/auth/social/resolve";
import {
  SOCIAL_BIND_TTL_MS,
  newSocialSecret,
} from "@backend/lib/auth/social/ticket";

/**
 * POST /api/painel/conta/identidades/iniciar — Feature-076.6.
 *
 * Começo da ida ao provedor pedida pela segurança da conta, COM SESSÃO:
 * - `vincular`: exige reautenticação recente (senha, ou o ticket `reauth`
 *   deste navegador) e o código do 2FA quando ligado;
 * - `reautenticar`: só para um provedor já vinculado; a própria ida ao
 *   provedor é a reautenticação (o callback confere que a identidade é desta
 *   conta e grava um ticket `reauth` de 5 min).
 *
 * Grava o vínculo do navegador e a intenção assinada (usuário da sessão,
 * finalidade, provedor, tela de volta). A tela segue para o `signIn` do
 * Auth.js com o `authjsId` devolvido. Nada é vinculado aqui.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    provider: z.enum(["google", "microsoft"]),
    finalidade: z.enum(["vincular", "reautenticar"]),
    returnTo: z.string().max(60).optional(),
    password: z.string().max(200).optional(),
    code: z.string().max(40).optional(),
  })
  .strict();

const UNAVAILABLE = "Indisponível.";

export async function POST(req: NextRequest) {
  try {
    const refused = refuseCrossSiteAccountRequest(req);
    if (refused) return refused;
    const me = await requireSessionAuth();

    if (
      !(
        await consumeSharedRateLimit(
          `social-account-start:${me.id}`,
          10,
          15 * 60 * 1000,
        )
      ).ok
    ) {
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde alguns minutos." },
        { status: 429, headers: ACCOUNT_NO_STORE },
      );
    }

    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Pedido inválido." },
        { status: 400, headers: ACCOUNT_NO_STORE },
      );
    }
    const { provider, finalidade } = parsed.data;
    const enabled = enabledSocialProviders(process.env).find(
      (p) => p.definition.key === provider,
    );
    if (!enabled) {
      return NextResponse.json(
        { error: UNAVAILABLE },
        { status: 404, headers: ACCOUNT_NO_STORE },
      );
    }

    // Master, equipe da agência, IA e conta inativa não usam provedor externo.
    const account = await loadSocialAccount(prisma, me.id);
    if (!account || socialIneligibility(account.facts)) {
      return NextResponse.json(
        { error: UNAVAILABLE },
        { status: 403, headers: ACCOUNT_NO_STORE },
      );
    }

    const sameProvider = await prisma.userIdentity.count({
      where: { userId: me.id, provider },
    });
    if (finalidade === "reautenticar" && sameProvider === 0) {
      return NextResponse.json(
        { error: UNAVAILABLE },
        { status: 404, headers: ACCOUNT_NO_STORE },
      );
    }
    if (finalidade === "vincular") {
      if (sameProvider > 0) {
        return NextResponse.json(
          {
            error:
              "Sua conta já tem um acesso desse provedor. Desvincule o atual antes de vincular outro.",
          },
          { status: 409, headers: ACCOUNT_NO_STORE },
        );
      }
      const proof = await verifyAccountProof({
        userId: me.id,
        password: parsed.data.password,
        code: parsed.data.code,
        cookieHeader: req.headers.get("cookie"),
      });
      if (!proof.ok) {
        return NextResponse.json(
          { error: proof.error ?? SOCIAL_ACCOUNT_PROOF_MESSAGE },
          { status: proof.status, headers: ACCOUNT_NO_STORE },
        );
      }
      if (proof.backupCodes) {
        await prisma.user.update({
          where: { id: me.id },
          data: { twoFactorBackupCodes: proof.backupCodes },
        });
      }
    }

    const binding = newSocialSecret();
    const intent = signSocialAccountIntent(
      {
        v: 1,
        purpose: finalidade === "vincular" ? "link" : "reauth",
        userId: me.id,
        provider,
        returnTo: socialAccountReturnPath(parsed.data.returnTo),
        iat: Date.now(),
      },
      binding,
    );
    if (!intent) {
      return NextResponse.json(
        { error: UNAVAILABLE },
        { status: 503, headers: ACCOUNT_NO_STORE },
      );
    }

    const res = NextResponse.json(
      {
        ok: true,
        authjsId: enabled.definition.authjsId,
        // A Microsoft aceita forçar novo login; o Google não (ver §7.10).
        authorizationParams:
          provider === "microsoft"
            ? { prompt: "login" }
            : { prompt: "select_account" },
      },
      { headers: ACCOUNT_NO_STORE },
    );
    const ttl = SOCIAL_BIND_TTL_MS / 1000;
    for (const cookie of [
      serializeSocialCookie(
        socialCookieName(SOCIAL_BIND_COOKIE_BASE),
        binding,
        ttl,
      ),
      serializeSocialCookie(
        socialCookieName(SOCIAL_ACCOUNT_COOKIE_BASE),
        intent,
        ttl,
      ),
      // Nada de login, cadastro ou ticket velho nesta ida ao provedor.
      serializeSocialCookie(socialCookieName(SOCIAL_TICKET_COOKIE_BASE), "", 0),
      serializeSocialCookie(socialCookieName(SOCIAL_SIGNUP_COOKIE_BASE), "", 0),
      serializeSocialCookie(socialCookieName(SOCIAL_NEXT_COOKIE_BASE), "", 0),
    ]) {
      res.headers.append("set-cookie", cookie);
    }
    return res;
  } catch (error) {
    return handleApiError(error);
  }
}
