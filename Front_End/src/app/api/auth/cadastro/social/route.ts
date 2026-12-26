import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  SOCIAL_SIGNUP_CODE_MESSAGE,
  SOCIAL_SIGNUP_CONFLICT_MESSAGE,
  SOCIAL_SIGNUP_EXPIRED_MESSAGE,
  createSocialSignupAccount,
  readSocialSignupTicket,
  sendSocialSignupCode,
  signupEmailProvenByProvider,
  verifySocialSignupCode,
} from "@backend/lib/auth/social/signup";
import {
  configuredAppOrigins,
  trustedClientIp,
} from "@backend/lib/public-origin";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import {
  assertSameOriginJson,
  RequestGuardError,
} from "@backend/lib/saas-billing/request-guard";
import { getPublicOffer } from "@backend/lib/saas-catalog/public-offer";
import { currentSignupRelease } from "@backend/lib/saas-catalog/release";
import {
  publicSignupEnabled,
  SIGNUP_RATE_MESSAGE,
  SIGNUP_REFUSED_MESSAGE,
  signupTurnstileConfigured,
  turnstileRefusal,
} from "@backend/lib/saas-signup/access";
import { checkBirthDate, type BirthDate } from "@backend/lib/saas-signup/age";
import { AGREEMENT_COOKIE } from "@backend/lib/saas-agreements/cookie";
import { normalizeAgreementCode } from "@backend/lib/saas-agreements/validation";
import { TRIAL_HOME_PATH } from "@backend/lib/saas-signup/destination";
import { truncateIpForConsent } from "@backend/lib/saas-signup/terms";
import {
  adultDeclarationFields,
  TRIAL_DEFAULT_ORGANIZATION_NAME,
} from "@backend/lib/saas-signup/validation";
import {
  SIGNUP_PRIVACY_VERSION,
  SIGNUP_TERMS_VERSION,
} from "@backend/lib/saas-signup/terms";
import { hasMarketingConsentFromRequest } from "@backend/lib/tracking/cookieConsent";
import {
  readLegisproAttribution,
  sendLegisproCompleteRegistration,
} from "@backend/lib/tracking/legispro-registration";
import { checkTurnstile } from "@backend/lib/turnstile";

/**
 * Feature-076.5 — POST /api/auth/cadastro/social: conclui o cadastro com
 * Google ou Microsoft começado numa tela de cadastro (hoje, o teste grátis do
 * LegisPro da 074).
 *
 * Duas chamadas no máximo:
 * 1. sem `code`: termos, maioridade, Turnstile. Gmail comprovado → cria a
 *    conta na hora. Senão → código para o e-mail (resposta `codigo`, igual
 *    para e-mail livre e de conta existente);
 * 2. com `code`: o mesmo formulário + o código → cria a conta.
 *
 * Produto, intenção e indicação saem do ticket (contexto gravado antes do
 * provedor), nunca do corpo. Sem senha. O teste é concedido depois, pelo
 * caminho da 074 (`/api/auth/cadastro/concluir`, `provision_trial`), com o
 * registro anti-repetição da 076.3. Desligado (`SAAS_PUBLIC_SIGNUP`), 404.
 *
 * CSRF: corpo JSON, `Origin` conhecida e nada cross-site; o ticket e o
 * vínculo só existem em cookies httpOnly `SameSite=Lax` deste navegador.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const WINDOW_MS = 15 * 60 * 1000;

const bodySchema = z
  .object({
    /** Opcional, como no teste da 074: sem ele vale o nome padrão. */
    organizationName: z
      .string()
      .trim()
      .min(2, "Informe o nome do escritório.")
      .max(120)
      .optional(),
    /** Só quando o provedor não informou e-mail. */
    email: z
      .string()
      .trim()
      .email("Informe um e-mail válido.")
      .max(200)
      .transform((value) => value.toLowerCase())
      .optional(),
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, SOCIAL_SIGNUP_CODE_MESSAGE)
      .optional(),
    turnstileToken: z.string().max(4_000).optional(),
    acceptTerms: z.literal(true, {
      message: "Aceite os Termos de Uso e a Política de Privacidade.",
    }),
    termsVersion: z.literal(SIGNUP_TERMS_VERSION, {
      message: "Os Termos mudaram. Atualize a página e aceite de novo.",
    }),
    privacyVersion: z.literal(SIGNUP_PRIVACY_VERSION, {
      message: "A Política mudou. Atualize a página e aceite de novo.",
    }),
    adultDeclaration: adultDeclarationFields.adultDeclaration,
    adultDeclarationVersion: adultDeclarationFields.adultDeclarationVersion,
    /** Opcional no LegisPro (074.3); quando vem, a regra de idade vale. */
    birthDate: adultDeclarationFields.birthDate.optional(),
  })
  .strict();

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  if (!publicSignupEnabled()) return json({ error: "Não encontrado." }, 404);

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
      return json({ error: "Requisição recusada." }, 403);
    }
    throw error;
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Revise os dados e tente de novo.",
      },
      400,
    );
  }
  const body = parsed.data;
  const now = new Date();
  let birthDate: BirthDate | null = null;
  if (body.birthDate !== undefined) {
    const age = checkBirthDate(body.birthDate, now);
    if (!age.ok) return json({ error: age.message }, 400);
    birthDate = age.birthDate;
  }

  const ip = trustedClientIp(req);
  const remoteIp = ip === "direct" || ip === "untrusted" ? undefined : ip;

  const read = await readSocialSignupTicket({
    cookieHeader: req.headers.get("cookie"),
    now,
  });
  if (!read.ok) {
    return json({ error: SOCIAL_SIGNUP_EXPIRED_MESSAGE, expired: true }, 410);
  }
  const { ticket, binding } = read;
  const { productKey } = ticket.context;

  // Mesma régua do cadastro com senha: por IP, e o Turnstile no envio que
  // dispara e-mail ou cria conta sem código.
  if (body.code === undefined) {
    if (!(await consumeSharedRateLimit(`signup-ip:${ip}`, 5, WINDOW_MS)).ok) {
      return json({ error: SIGNUP_RATE_MESSAGE }, 429);
    }
    if (!signupTurnstileConfigured()) {
      return json({ error: SIGNUP_REFUSED_MESSAGE }, 403);
    }
    const human = await checkTurnstile(body.turnstileToken, remoteIp, {
      expectedHostnames: configuredAppOrigins().map((o) => new URL(o).hostname),
    });
    if (!human.ok) return json(turnstileRefusal(human.reason), 403);
  } else if (
    !(
      await consumeSharedRateLimit(`social-signup-code-ip:${ip}`, 20, WINDOW_MS)
    ).ok
  ) {
    return json({ error: SIGNUP_RATE_MESSAGE }, 429);
  }

  try {
    // Mesmas travas da 074: versão publicada e teste ligado AGORA. Nada é
    // criado sem elas.
    if (!(await currentSignupRelease(prisma, productKey))) {
      return json(
        {
          error:
            "Ainda não há uma versão publicada para criar a organização. Nada foi concedido.",
        },
        409,
      );
    }
    const offer = await getPublicOffer(prisma, productKey, now);
    if (offer?.trialStatus !== "on" || offer.trialDays <= 0) {
      return json(
        {
          error:
            offer?.trialStatus === "off"
              ? "O teste grátis não está disponível agora. Você pode ver o exemplo de publicação ou assinar."
              : "Não conseguimos confirmar o teste grátis agora. Tente de novo em instantes.",
          trialUnavailable: true,
          trialStatus: offer?.trialStatus ?? "unknown",
        },
        409,
      );
    }

    let email: string;
    if (body.code !== undefined) {
      // Etapa 2: só vale o e-mail que recebeu o código.
      if (!ticket.signupEmail) {
        return json({ error: SOCIAL_SIGNUP_CODE_MESSAGE }, 400);
      }
      if (!(await verifySocialSignupCode({ ticket, code: body.code, now }))) {
        return json({ error: SOCIAL_SIGNUP_CODE_MESSAGE }, 400);
      }
      email = ticket.signupEmail;
    } else {
      if (ticket.email && body.email && body.email !== ticket.email) {
        return json({ error: "Revise os dados e tente de novo." }, 400);
      }
      const candidate = ticket.email ?? body.email;
      if (!candidate) {
        return json({ error: "Informe seu e-mail.", needsEmail: true }, 400);
      }
      if (
        !(
          await consumeSharedRateLimit(
            `signup-email:${candidate}`,
            3,
            60 * 60 * 1000,
          )
        ).ok
      ) {
        return json({ error: SIGNUP_RATE_MESSAGE }, 429);
      }
      if (!signupEmailProvenByProvider(ticket, candidate)) {
        const sent = await sendSocialSignupCode({
          ticket,
          email: candidate,
          now,
        });
        if (sent === "limit") return json({ error: SIGNUP_RATE_MESSAGE }, 429);
        if (sent === "unavailable") {
          return json(
            { error: "Não foi possível enviar o código agora. Tente de novo." },
            503,
          );
        }
        return json({ ok: true, step: "codigo", email: candidate });
      }
      email = candidate;
    }

    const created = await createSocialSignupAccount({
      ticket,
      binding,
      email,
      organizationName:
        body.organizationName ?? TRIAL_DEFAULT_ORGANIZATION_NAME,
      adult: { birthDate, declaredAt: now },
      consent: {
        ipTruncated: truncateIpForConsent(ip),
        userAgent: req.headers.get("user-agent"),
      },
      // Feature-078: só o código; revalidado na concessão do teste.
      agreementCode: normalizeAgreementCode(
        req.cookies.get(AGREEMENT_COOKIE)?.value,
      ),
      now,
    });
    if (!created.ok) {
      return created.reason === "conflict"
        ? json({ error: SOCIAL_SIGNUP_CONFLICT_MESSAGE, existing: true }, 409)
        : json({ error: SOCIAL_SIGNUP_EXPIRED_MESSAGE, expired: true }, 410);
    }

    // Conversão: a MESMA regra de consentimento do cadastro com senha.
    if (productKey === "erp_juridico") {
      await sendLegisproCompleteRegistration({
        requestUrl: req.url,
        marketingConsent:
          hasMarketingConsentFromRequest(req) ||
          req.cookies.get("lp_mkt_consent")?.value === "granted",
        userId: created.userId,
        plan: null,
        ...readLegisproAttribution(req.cookies.get("lp_meta_attr")?.value),
        clientIp: remoteIp ?? null,
        userAgent: req.headers.get("user-agent"),
      }).catch(() => undefined);
    }

    const res = json({ ok: true, step: "entrar", next: TRIAL_HOME_PATH });
    for (const cookie of created.setCookies) {
      res.headers.append("set-cookie", cookie);
    }
    return res;
  } catch {
    return json({ error: "Não foi possível concluir o cadastro." }, 500);
  }
}
