import { NextRequest, NextResponse } from "next/server";
import { ConflictError } from "@backend/lib/api-errors";
import { prisma } from "@backend/lib/prisma";
import { organizationOwnerUserId } from "@backend/lib/saas-legispro-bridge/support-bridge";
import { registrationDataBodySchema } from "@backend/lib/saas-signup/registration-data";
import {
  loadRegistrationData,
  saveRegistrationData,
} from "@backend/lib/saas-signup/registration-data-repository";
import { legisproReadRoute, withLegisproOrganization } from "../read-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

async function ownerOf(organizationId: string): Promise<string> {
  const ownerId = await organizationOwnerUserId(prisma, organizationId);
  if (!ownerId) {
    throw new ConflictError("O escritório ainda não tem titular ativo.");
  }
  return ownerId;
}

/**
 * Rota de MÁQUINA (Feature-077): dados cadastrais do TITULAR do escritório,
 * para o popup do LegisPro nos 2 últimos dias do teste. A organização vem do
 * slug autenticado (`x-platform-secret`), nunca do corpo; o titular é o dono
 * ativo do tenant. CPF/CNPJ volta mascarado. Nada é logado.
 *
 * GET ?tenantSlug=… → signupVia, intent, trialEndsAt, profileComplete,
 *                     missingFields e o que já está preenchido
 * PUT ?tenantSlug=… → valida e grava (campo ausente = manter o gravado);
 *                     400 com `fieldErrors` quando algo não confere
 */
export function GET(req: NextRequest) {
  return legisproReadRoute(
    req,
    "dados-cadastrais",
    async (db, organizationId) =>
      loadRegistrationData(db, await ownerOf(organizationId), organizationId),
  );
}

export function PUT(req: NextRequest) {
  return withLegisproOrganization(
    req,
    "dados-cadastrais",
    async (organizationId) => {
      const parsed = registrationDataBodySchema.safeParse(
        await req.json().catch(() => null),
      );
      if (!parsed.success) {
        return NextResponse.json(
          { error: "dados inválidos" },
          { status: 400, headers: NO_STORE },
        );
      }
      const result = await saveRegistrationData(
        prisma,
        await ownerOf(organizationId),
        organizationId,
        parsed.data,
        new Date(),
      );
      if (!result.ok) {
        return NextResponse.json(
          {
            error: "Revise os dados destacados.",
            code: "INVALID_INPUT",
            fieldErrors: result.fieldErrors,
          },
          { status: 400, headers: NO_STORE },
        );
      }
      return NextResponse.json(result.view, { headers: NO_STORE });
    },
  );
}
