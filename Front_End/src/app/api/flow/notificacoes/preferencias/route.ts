import { NextResponse, type NextRequest } from "next/server";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  listPreferences,
  preferenceSchema,
  setPreference,
} from "@backend/lib/saas-client-notifications/repository";
import { ALWAYS_ON } from "@backend/lib/saas-client-notifications/types";
import { notificationContext } from "../context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/flow/notificacoes/preferencias — da pessoa da sessão. */
export async function GET() {
  try {
    return await withTenantScope(async (auth) => {
      const ctx = await notificationContext(auth);
      return NextResponse.json({
        items: await listPreferences(
          prisma,
          ctx.organizationId,
          ctx.subjectKey,
        ),
      });
    });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PUT — liga ou desliga uma categoria. Sistema e Financeiro não desligam. */
export async function PUT(request: NextRequest) {
  try {
    return await withTenantScope(async (auth) => {
      const ctx = await notificationContext(auth);
      const parsed = preferenceSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) throw new BadRequestError("Preferência inválida.");
      if (!parsed.data.enabled && ALWAYS_ON.includes(parsed.data.category)) {
        throw new BadRequestError("Esta categoria não pode ser desligada.");
      }
      await setPreference(
        prisma,
        ctx.organizationId,
        ctx.subjectKey,
        parsed.data,
      );
      return NextResponse.json({ ok: true });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
