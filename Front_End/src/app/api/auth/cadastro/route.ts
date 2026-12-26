import { NextRequest, NextResponse } from "next/server";

import {
  PENDING_VERIFY_COOKIE,
  pendingVerifyCookieOptions,
  signPendingVerify,
} from "@backend/lib/auth/pending-verify-cookie";
import {
  configuredAppOrigins,
  trustedClientIp,
} from "@backend/lib/public-origin";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { checkTurnstile } from "@backend/lib/turnstile";
import {
  publicSignupEnabled,
  SIGNUP_ACK,
  SIGNUP_RATE_MESSAGE,
  SIGNUP_REFUSED_MESSAGE,
  signupTurnstileConfigured,
  turnstileRefusal,
} from "@backend/lib/saas-signup/access";
import { prisma } from "@backend/lib/prisma";
import { currentSignupRelease } from "@backend/lib/saas-catalog/release";
import {
  resolveSignupProduct,
  SIGNUP_PRODUCT_KEY,
} from "@backend/lib/saas-signup/products";
import { AGREEMENT_COOKIE } from "@backend/lib/saas-agreements/cookie";
import { normalizeAgreementCode } from "@backend/lib/saas-agreements/validation";
import {
  REFERRAL_COOKIE,
  resolveSignupRef,
} from "@backend/lib/saas-referral/cookie";
import { registerPublicSignup } from "@backend/lib/saas-signup/repository";
import { parseSignupPlanChoice } from "@backend/lib/saas-signup/destination";
import { sendExistingAccountEmail } from "@backend/lib/saas-signup/existing-account-email";
import { sendVerificationEmail } from "@backend/lib/saas-signup/verification-email";
import { truncateIpForConsent } from "@backend/lib/saas-signup/terms";
import { checkBirthDate, type BirthDate } from "@backend/lib/saas-signup/age";
import {
  signupBodySchema,
  TRIAL_DEFAULT_ORGANIZATION_NAME,
} from "@backend/lib/saas-signup/validation";
import { getPublicOffer } from "@backend/lib/saas-catalog/public-offer";
import { hasMarketingConsentFromRequest } from "@backend/lib/tracking/cookieConsent";
import {
  readLegisproAttribution,
  sendLegisproCompleteRegistration,
} from "@backend/lib/tracking/legispro-registration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/auth/cadastro — conta pendente. Desligado, responde 404. */
export async function POST(req: NextRequest) {
  if (!publicSignupEnabled()) {
    return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const parsed = signupBodySchema.safeParse(body);
  if (!parsed.success) {
    const message =
      parsed.error.issues[0]?.message ?? "Revise os dados e tente de novo.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  // Feature-049: a idade já foi conferida no schema; aqui sai a data
  // canônica com o mesmo relógio. Menor de 18 nunca chega até aqui, e nada
  // da tentativa recusada é gravado (nem o contador de tentativas).
  // Feature-074.3: no LegisPro a data é opcional; sem ela fica só a
  // declaração explícita (nunca presumida).
  const now = new Date();
  let birthDate: BirthDate | null = null;
  if (parsed.data.birthDate !== undefined) {
    const age = checkBirthDate(parsed.data.birthDate, now);
    if (!age.ok) {
      return NextResponse.json({ error: age.message }, { status: 400 });
    }
    birthDate = age.birthDate;
  }
  const trial = parsed.data.intencao === "teste";

  const email = parsed.data.email;
  const ip = trustedClientIp(req);
  const remoteIp = ip === "direct" || ip === "untrusted" ? undefined : ip;
  if (
    !(await consumeSharedRateLimit(`signup-ip:${ip}`, 5, 15 * 60 * 1000)).ok ||
    !(await consumeSharedRateLimit(`signup-email:${email}`, 3, 60 * 60 * 1000))
      .ok
  ) {
    return NextResponse.json({ error: SIGNUP_RATE_MESSAGE }, { status: 429 });
  }

  if (!signupTurnstileConfigured()) {
    return NextResponse.json(
      { error: SIGNUP_REFUSED_MESSAGE },
      { status: 403 },
    );
  }
  // Feature-036: o motivo da recusa (vencido, inválido, fora do ar) vira
  // mensagem específica; o hostname do token tem de ser o deste site.
  const human = await checkTurnstile(parsed.data.turnstileToken, remoteIp, {
    expectedHostnames: configuredAppOrigins().map((o) => new URL(o).hostname),
  });
  if (!human.ok) {
    return NextResponse.json(turnstileRefusal(human.reason), { status: 403 });
  }

  // Produto do cadastro (Feature-032.3). O schema já recusou valor fora da
  // lista fechada (400); aqui só sai o produto canônico (`legispro` → erp).
  const resolved = resolveSignupProduct(parsed.data.produto);
  if (!resolved.ok) {
    return NextResponse.json({ error: "Produto inválido." }, { status: 400 });
  }
  const productKey = resolved.productKey;

  try {
    // Produto escolhido (não o padrão) sem versão liberada: não cria usuário
    // nem rascunho. O cadastro do Flow segue como sempre (confere no concluir).
    if (
      productKey !== SIGNUP_PRODUCT_KEY &&
      !(await currentSignupRelease(prisma, productKey))
    ) {
      return NextResponse.json(
        {
          error:
            "Ainda não há uma versão publicada para criar a organização. Nada foi concedido.",
        },
        { status: 409 },
      );
    }
    // Feature-074.3: teste só com a política confirmando dias agora. Falha
    // de leitura (`unknown`) ou teste desligado não criam conta: a tela
    // explica e oferece o exemplo ou a assinatura.
    if (trial) {
      const offer = await getPublicOffer(prisma, productKey, now);
      if (offer?.trialStatus !== "on" || offer.trialDays <= 0) {
        return NextResponse.json(
          {
            error:
              offer?.trialStatus === "off"
                ? "O teste grátis não está disponível agora. Você pode ver o exemplo de publicação ou assinar."
                : "Não conseguimos confirmar o teste grátis agora. Tente de novo em instantes.",
            trialUnavailable: true,
            trialStatus: offer?.trialStatus ?? "unknown",
          },
          { status: 409 },
        );
      }
    }
    // 033.C3: o aceite dos termos (já validado no schema) é gravado com a
    // conta: versões vigentes, data/hora do servidor e IP truncado.
    const result = await registerPublicSignup({
      organizationName:
        parsed.data.organizationName ?? TRIAL_DEFAULT_ORGANIZATION_NAME,
      intent: trial ? "trial" : "purchase",
      // Feature-078: fica no rascunho para sobreviver à confirmação do e-mail
      // em outro aparelho. Só o código; nada é concedido aqui.
      agreementCode: trial
        ? normalizeAgreementCode(req.cookies.get(AGREEMENT_COOKIE)?.value)
        : null,
      email: parsed.data.email,
      password: parsed.data.password,
      // Feature-038.1: o link do corpo vale mais; sem ele, o cookie de 30 dias.
      ref:
        resolveSignupRef(
          parsed.data.ref,
          req.cookies.get(REFERRAL_COOKIE)?.value,
        ) ?? undefined,
      contact: parsed.data.contact,
      productKey,
      // Feature-036: escolha da landing no rascunho (lista fechada).
      // 074.3: o teste não leva plano pré-selecionado (nada força pagamento).
      planChoice: trial
        ? null
        : parseSignupPlanChoice(
            parsed.data.plano && parsed.data.ciclo
              ? `${parsed.data.plano}.${parsed.data.ciclo}`
              : null,
          ),
      adult: { birthDate, declaredAt: now },
      consent: {
        ipTruncated: truncateIpForConsent(ip),
        userAgent: req.headers.get("user-agent"),
      },
    });
    const userId =
      result.outcome === "created" ? result.userId : result.resendUserId;
    if (result.outcome === "created" && productKey === "erp_juridico") {
      const attribution = readLegisproAttribution(
        req.cookies.get("lp_meta_attr")?.value,
      );
      await sendLegisproCompleteRegistration({
        requestUrl: req.url,
        // Mesma regra do Subscribe: aceite da LeadForge ou da landing.
        marketingConsent:
          hasMarketingConsentFromRequest(req) ||
          req.cookies.get("lp_mkt_consent")?.value === "granted",
        userId: result.userId,
        plan: parseSignupPlanChoice(
          parsed.data.plano && parsed.data.ciclo
            ? `${parsed.data.plano}.${parsed.data.ciclo}`
            : null,
        ),
        ...attribution,
        clientIp: remoteIp ?? null,
        userAgent: req.headers.get("user-agent"),
      }).catch(() => undefined);
    }
    // 033.C2: conta já verificada não recebe código; recebe o aviso "você já
    // tem conta", no endereço dono dela. A resposta HTTP continua idêntica e o
    // envio é limitado a um por 6 h por e-mail.
    if (
      result.outcome === "existing" &&
      !result.resendUserId &&
      (
        await consumeSharedRateLimit(
          `signup-existing-mail:${email}`,
          1,
          6 * 60 * 60 * 1000,
        )
      ).ok
    ) {
      await sendExistingAccountEmail(email, productKey);
    }
    const response = NextResponse.json(SIGNUP_ACK);
    // 033.C1: o cookie só nasce quando um código/link foi realmente emitido.
    // Conta já verificada (userId nulo) não ganha cookie; a resposta é igual.
    if (userId && (await sendVerificationEmail(userId))) {
      const value = signPendingVerify(userId);
      if (value) {
        response.cookies.set(
          PENDING_VERIFY_COOKIE,
          value,
          pendingVerifyCookieOptions(),
        );
      }
    }
    return response;
  } catch {
    return NextResponse.json(
      { error: "Não foi possível concluir o cadastro." },
      { status: 500 },
    );
  }
}
