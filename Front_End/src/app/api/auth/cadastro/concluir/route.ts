import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

import { trustedClientIp } from "@backend/lib/public-origin";
import { AgreementError } from "@backend/lib/saas-agreements/errors";
import { limitAgreementAttempts } from "@backend/lib/saas-agreements/join";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { SaasCatalogError } from "@backend/lib/saas-catalog/publication";
import { publicSignupEnabled } from "@backend/lib/saas-signup/access";
import { SignupFlowError } from "@backend/lib/saas-signup/errors";
import { completeFreeSignup } from "@backend/lib/saas-signup/provision";
import { TRIAL_TEMPORARILY_UNAVAILABLE_MESSAGE } from "@backend/lib/saas-signup/trial-claim-store";
import {
  SIGNUP_PLAN_COOKIE,
  signupDestination,
} from "@backend/lib/saas-signup/destination";
import { isLegisproProduct } from "@backend/lib/saas-signup/key";
import { concludeBodySchema } from "@backend/lib/saas-signup/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/auth/cadastro/concluir — adia o 2FA ou concede o Free. */
export async function POST(req: NextRequest) {
  if (!publicSignupEnabled()) {
    return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
  }
  try {
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => null);
    const parsed = concludeBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Revise os dados e tente de novo." },
        { status: 400 },
      );
    }
    const { convenio } = parsed.data;
    if (convenio) await limitAgreementAttempts(me.id, trustedClientIp(req));
    const result = await completeFreeSignup({
      userId: me.id,
      action: parsed.data.action,
      now: new Date(),
      agreement: convenio
        ? {
            code: convenio.codigo,
            identity: {
              nome: convenio.nome,
              oab: convenio.oab,
              uf: convenio.uf,
              cpf: convenio.cpf,
            },
          }
        : null,
    });
    if (result.kind === "deferred") {
      return NextResponse.json({ ok: true, deferred: true });
    }
    return NextResponse.json({
      ok: true,
      created: result.created,
      endsAt: result.endsAt,
      organizationName: result.organizationName,
      charged: false,
      // Legispro: segue para a contratação (plano e ciclo do cookie,
      // validados) ou, no teste (074.3), para a casa do teste.
      ...(isLegisproProduct(result.productKey)
        ? {
            next: signupDestination(
              result.productKey,
              (await cookies()).get(SIGNUP_PLAN_COOKIE)?.value,
              parsed.data.action === "provision_trial" ? "trial" : null,
            ),
          }
        : {}),
    });
  } catch (error) {
    // Feature-078: convênio recusado. A transação foi desfeita: nada foi
    // criado; a tela deixa corrigir ou seguir com o teste padrão.
    if (error instanceof AgreementError) {
      return NextResponse.json(
        { error: error.message, code: "AGREEMENT_REFUSED" },
        { status: error.status },
      );
    }
    if (error instanceof SignupFlowError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    if (
      error instanceof SaasCatalogError &&
      error.code === "LIMITS_NOT_APPROVED"
    ) {
      return NextResponse.json(
        {
          error:
            "Ainda não há uma versão publicada para criar a organização. Nada foi concedido.",
        },
        { status: 409 },
      );
    }
    // Feature-076.3: trava da concessão (corrida que passou da conferência do
    // cadastro). A transação foi desfeita: nada foi criado.
    if (
      error instanceof SaasCatalogError &&
      error.code === "TRIAL_ALREADY_USED"
    ) {
      return NextResponse.json(
        {
          error:
            "O teste grátis já foi usado com este e-mail ou esta conta. Nada foi criado nem cobrado. Você pode assinar um plano para continuar.",
        },
        { status: 409 },
      );
    }
    if (
      error instanceof SaasCatalogError &&
      error.code === "TRIAL_UNAVAILABLE"
    ) {
      return NextResponse.json(
        { error: TRIAL_TEMPORARILY_UNAVAILABLE_MESSAGE },
        { status: 409 },
      );
    }
    // Versão sem condições de teste (promoção): nada foi concedido.
    if (
      error instanceof SaasCatalogError &&
      error.code === "PROMOTION_WINDOW"
    ) {
      return NextResponse.json(
        {
          error:
            "A versão publicada ainda não está pronta para criar a organização. Nada foi concedido.",
        },
        { status: 409 },
      );
    }
    const status =
      error instanceof Error && "status" in error
        ? Number((error as { status?: number }).status)
        : 500;
    if (status === 401 || status === 403) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Acesso negado" },
        { status },
      );
    }
    return NextResponse.json(
      { error: "Não foi possível concluir o cadastro." },
      { status: 500 },
    );
  }
}
