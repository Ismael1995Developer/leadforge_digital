import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  createAgentApiKey,
  listAgentApiKeys,
} from "@backend/lib/usuarios/api-keys";
import { requireOwnerScope } from "@backend/lib/usuarios/tenant-scope";
import { createApiKeySchema } from "@backend/lib/usuarios/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/painel/usuarios/[id]/chaves-api — chaves do agente de IA (só
 * prefixo, status e datas; o segredo nunca volta). Dono da conta ou Master,
 * com o alvo provado membro do mesmo tenant (ver `lib/usuarios/api-keys.ts`).
 */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const scope = await requireOwnerScope();
    const { id } = await params;
    const keys = await listAgentApiKeys(id, scope);
    return NextResponse.json({ keys });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * POST /api/painel/usuarios/[id]/chaves-api — gera uma chave nova. A resposta
 * traz o segredo UMA vez; `no-store` impede que fique em cache de navegador
 * ou proxy.
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const scope = await requireOwnerScope();
    const { id } = await params;
    const input = createApiKeySchema.parse(await req.json());
    const result = await createAgentApiKey(id, scope, input);
    return NextResponse.json(result, {
      status: 201,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
