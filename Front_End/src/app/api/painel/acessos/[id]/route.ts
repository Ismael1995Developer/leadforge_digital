import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  getAccess,
  updateAccess,
  softDeleteAccess,
} from "@backend/lib/acessos/repository";
import { updateAccessSchema } from "@backend/lib/acessos/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Devolve UM acesso, com a senha decifrada — é o que a tela de edição usa.
 *
 * Continua disponível a quem trabalha no espaço (tirar isso quebraria o uso
 * diário: quem opera a conta do cliente precisa da senha). O que mudou é que
 * a revelação deixou de ser invisível: cada uma entra na trilha e passa por
 * limite de taxa, então varrer o cofre inteiro registro a registro para de
 * ser indistinguível do uso normal.
 *
 * A trilha guarda QUEM revelou e QUAL registro — nunca o valor.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;

    // Uso normal abre alguns acessos por vez; varredura do cofre inteiro bate
    // no teto e fica registrada como recusa.
    const limite = rateLimit(`vault-reveal:${user.id}`, 40, 10 * 60 * 1000);
    if (!limite.ok) {
      return NextResponse.json(
        {
          error: "Muitas consultas seguidas ao cofre. Aguarde alguns minutos.",
        },
        { status: 429, headers: { "Cache-Control": "no-store" } },
      );
    }

    const access = await getAccess(id);
    if (!access) throw new NotFoundError("Acesso não encontrado");

    if (access.password) {
      const [tenantId, space] = await Promise.all([
        getCurrentTenantId(),
        getActiveSpaceId(),
      ]);
      await recordActivity({
        tenantId,
        userId: user.id,
        actorName: user.name,
        space,
        type: "VAULT_SECRET_REVEALED",
        module: "acessos",
        entity: "ClientAccess",
        entityId: id,
        // Plataforma identifica o registro sem expor credencial.
        changes: [{ field: "plataforma", from: null, to: access.platform }],
      });
    }

    return NextResponse.json(
      { access },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, private",
        },
      },
    );
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json();
    const parsed = updateAccessSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const access = await updateAccess(id, parsed.data);
    return NextResponse.json({ access });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    await softDeleteAccess(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
