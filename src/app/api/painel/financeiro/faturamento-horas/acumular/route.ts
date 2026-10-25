import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import { prisma } from "@/lib/prisma";
import { getBusinessHours } from "@/lib/empresa/repository";
import {
  accumulatePendingCompetences,
  findPendingCompetences,
} from "@/lib/faturamento-horas/accumulate";
import {
  actorOf,
  assertBillableClient,
  hourlyBillingScope,
} from "@/lib/faturamento-horas/repository";
import { currentMonthPeriod } from "@/lib/faturamento-horas/period";
import { accumulateSchema } from "@/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET ?clientId= — competências pendentes (somente leitura): meses com valor
 * faturável ainda não faturado, e o fechamento que já cobre cada um.
 */
export async function GET(req: NextRequest) {
  try {
    const access = await requireFinance("read");
    const input = accumulateSchema.parse({
      clientId: req.nextUrl.searchParams.get("clientId") ?? "",
      fromDate: req.nextUrl.searchParams.get("fromDate") ?? "",
      beforeDate: req.nextUrl.searchParams.get("beforeDate") ?? undefined,
    });
    const scope = hourlyBillingScope(access);
    await assertBillableClient(prisma, scope, input.clientId);
    const { timezone } = await getBusinessHours();
    const beforeDate =
      input.beforeDate ??
      currentMonthPeriod(new Date(), timezone).periodStartDate;
    const competences = await findPendingCompetences(prisma, scope, {
      clientId: input.clientId,
      fromDate: input.fromDate,
      beforeDate,
      timezone,
    });
    return NextResponse.json({
      fromDate: input.fromDate,
      beforeDate,
      competences,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * POST — cria o DRAFT de cada competência pendente sem fechamento (idempotente).
 * Não finaliza nem cobra. Chave de agente é recusada por `requireFinance`.
 */
export async function POST(req: NextRequest) {
  try {
    const access = await requireFinance("write");
    const input = accumulateSchema.parse(await req.json());
    const scope = hourlyBillingScope(access);
    await assertBillableClient(prisma, scope, input.clientId);
    const { timezone } = await getBusinessHours();
    const beforeDate =
      input.beforeDate ??
      currentMonthPeriod(new Date(), timezone).periodStartDate;
    const result = await accumulatePendingCompetences(
      prisma,
      scope,
      actorOf(access),
      {
        clientId: input.clientId,
        fromDate: input.fromDate,
        beforeDate,
        timezone,
      },
    );
    return NextResponse.json({
      fromDate: input.fromDate,
      beforeDate,
      ...result,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
