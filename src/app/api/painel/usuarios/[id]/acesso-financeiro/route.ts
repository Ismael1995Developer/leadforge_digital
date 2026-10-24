import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  listFinanceGrants,
  setFinanceGrants,
} from "@backend/lib/financeiro/access-grants";
import { setFinanceGrantsSchema } from "@backend/lib/financeiro/validation";
import { requireOwnerScope } from "@backend/lib/usuarios/tenant-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/painel/usuarios/[id]/acesso-financeiro — o que a pessoa (ou o
 * agente) pode no Financeiro, espaço a espaço. Só o dono da conta ou Master,
 * com o alvo provado membro do mesmo tenant (`requireOwnerScope` + o
 * repositório). Chave de API nunca passa por aqui.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const scope = await requireOwnerScope();
    const { id } = await params;
    const spaces = await listFinanceGrants(id, scope);
    return NextResponse.json({ spaces });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * PUT /api/painel/usuarios/[id]/acesso-financeiro — define as capacidades
 * de UM espaço (`{ space, capabilities }`; lista vazia revoga). Concede o que
 * falta, revoga o que sobrou e registra na trilha (`PERMISSION_CHANGED`).
 */
export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const scope = await requireOwnerScope();
    const { id } = await params;
    const input = setFinanceGrantsSchema.parse(await req.json());
    const spaces = await setFinanceGrants(
      id,
      input.space,
      input.capabilities,
      scope,
    );
    return NextResponse.json({ spaces });
  } catch (error) {
    return handleApiError(error);
  }
}
