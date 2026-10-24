/**
 * GET/POST /api/painel/configuracoes/empresa/horario-funcionamento/excecoes
 * — exceções autorizadas do calendário da empresa (D7): recesso, feriado
 * local, plantão. Por tenant, sem espaço — precedência sobre feriado
 * nacional e sobre a regra da semana no motor puro
 * (`Back_end/src/lib/tickets/business-calendar.ts`).
 *
 * Mesmo guard e mesma decisão arquitetural de
 * `horario-funcionamento/route.ts`: `requireTicketsOwner`, rota própria.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireTicketsOwner } from "@backend/lib/tickets/scope";
import {
  createCalendarException,
  listCalendarExceptions,
} from "@backend/lib/empresa/repository";
import { createCalendarExceptionSchema } from "@backend/lib/empresa/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireTicketsOwner();
    const exceptions = await listCalendarExceptions();
    return NextResponse.json({ exceptions });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user } = await requireTicketsOwner();
    const parsed = createCalendarExceptionSchema.safeParse(
      await req.json().catch(() => ({})),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const exception = await createCalendarException(parsed.data, user.id);
    return NextResponse.json({ exception }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
