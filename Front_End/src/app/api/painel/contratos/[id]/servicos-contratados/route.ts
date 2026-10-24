/**
 * GET /api/painel/contratos/[id]/servicos-contratados — serviços contratados
 * gerados pela ativação automática deste contrato (§17-19).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listContractedServicesByContract } from "@backend/lib/clientes/servicos-contratados";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const services = await listContractedServicesByContract(id);
    return NextResponse.json({ services });
  } catch (error) {
    return handleApiError(error);
  }
}
