import { NextRequest, NextResponse } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { organizationIdForUser } from "@backend/lib/client-hub/access";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { registrationDataBodySchema } from "@backend/lib/saas-signup/registration-data";
import { saveRegistrationData } from "@backend/lib/saas-signup/registration-data-repository";
import { billingResponse, guardMutation, ok } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Feature-077: o titular completa os dados cadastrais no checkout, antes de
 * pagar. Mesmo serviço da rota de máquina do LegisPro (rascunho do cadastro +
 * data de nascimento + cliente do CRM da agência). Só a própria conta; nada
 * vem do corpo além dos campos. Nada é logado.
 */
export async function PUT(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const limited = await consumeSharedRateLimit(
      `saas-dados-cadastrais:${me.id}`,
      20,
      60_000,
    );
    if (!limited.ok) {
      return NextResponse.json(
        { error: "Muitas tentativas. Tente de novo em instantes." },
        { status: 429, headers: { "Cache-Control": "no-store" } },
      );
    }
    const body = registrationDataBodySchema.parse(
      await req.json().catch(() => null),
    );
    const organization = await organizationIdForUser(me.id);
    const result = await saveRegistrationData(
      prisma,
      me.id,
      organization?.id ?? null,
      body,
      new Date(),
    );
    if (!result.ok) {
      return NextResponse.json(
        {
          error: "Revise os dados destacados.",
          code: "INVALID_INPUT",
          fieldErrors: result.fieldErrors,
        },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    return ok(result.view);
  } catch (error) {
    return billingResponse(error);
  }
}
