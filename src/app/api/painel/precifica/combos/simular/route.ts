/**
 * POST /api/painel/precifica/combos/simular — preview do preço automático de
 * um combo (§11) sem persistir. Recebe os itens selecionados (serviceId +
 * quantidade) e um desconto opcional; retorna a soma automática, o piso
 * protegido e os componentes consolidáveis detectados. Usado pelo ComboForm
 * a cada mudança na seleção de itens.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { simulateCombo } from "@backend/lib/comercial/repository";
import { comboSimulationSchema } from "@backend/lib/comercial/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    await requireAuth();
    const body = await req.json();
    const parsed = comboSimulationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const result = await simulateCombo({
      items: parsed.data.items.map((i) => ({
        serviceId: i.serviceId,
        quantity: i.quantity ?? 1,
      })),
      discountType: parsed.data.discountType,
      discountValue: parsed.data.discountValue,
      externalAddons: parsed.data.externalAddons,
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
