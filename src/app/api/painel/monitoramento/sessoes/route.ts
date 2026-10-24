/**
 * GET  /api/painel/monitoramento/sessoes  — sessões do tenant (admin) ou as
 *       próprias (qualquer usuário logado, com `?minhas=1`).
 * POST /api/painel/monitoramento/sessoes  — "Encerrar todas as sessões".
 *
 * Duas superfícies no mesmo arquivo porque são a mesma leitura com escopo
 * diferente. O escopo NUNCA vem do corpo: ou é o próprio usuário da sessão,
 * ou é o tenant provado por `requireTenantAdmin`.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireAuth } from "@backend/lib/auth-guard";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { readDeviceId } from "@backend/lib/monitoramento/device";
import {
  listSessions,
  revokeUserSessions,
} from "@backend/lib/monitoramento/repository";
import { recordAccess } from "@backend/lib/monitoramento/access";
import { recordActivity } from "@backend/lib/auditoria/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const deviceId = await readDeviceId();
    const minhas = req.nextUrl.searchParams.get("minhas") === "1";

    // Caminho de autoatendimento: qualquer usuário vê as PRÓPRIAS sessões.
    if (minhas) {
      const user = await requireAuth();
      const tenantId = await getCurrentTenantId();
      return NextResponse.json({
        sessions: await listSessions({
          tenantId,
          userId: user.id,
          // O dono da própria sessão vê o próprio IP.
          canSeeIp: true,
          currentDeviceId: deviceId,
        }),
      });
    }

    const access = await requireTenantAdmin();
    const userId = req.nextUrl.searchParams.get("usuario") ?? undefined;
    return NextResponse.json({
      sessions: await listSessions({
        tenantId: access.tenantId,
        userId,
        canSeeIp: true, // provado pelo guard: dono da conta ou Master
        currentDeviceId: deviceId,
      }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

const revokeSchema = z.object({ userId: z.string().min(1).max(64) }).strict();

export async function POST(req: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const parsed = revokeSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    }

    // IDOR: o alvo precisa pertencer AO TENANT que este administrador provou
    // administrar. Sem esta checagem, um id de outro tenant derrubaria a
    // sessão de alguém que não é dele.
    const { prisma } = await import("@backend/lib/prisma");
    const alvo = await prisma.user.findFirst({
      where: {
        id: parsed.data.userId,
        OR: [
          { tenantMemberships: { some: { tenantId: access.tenantId } } },
          // Master administrando um tenant: usuário sem membership ainda é
          // visível para ele, mas só quando o contexto é explícito.
          ...(access.master ? [{ id: parsed.data.userId }] : []),
        ],
      },
      select: { id: true, name: true },
    });
    if (!alvo) {
      return NextResponse.json(
        { error: "Usuário não encontrado neste tenant." },
        { status: 404 },
      );
    }

    const { sessions } = await revokeUserSessions({
      tenantId: access.tenantId,
      userId: alvo.id,
      actorId: access.user.id,
    });

    await Promise.all([
      recordAccess({
        tenantId: access.tenantId,
        kind: "SESSION_REVOKED",
        userId: alvo.id,
        ip:
          req.headers.get("cf-connecting-ip") ||
          req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
          null,
        userAgent: req.headers.get("user-agent"),
      }),
      recordActivity({
        tenantId: access.tenantId,
        userId: access.user.id,
        actorName: access.user.name,
        type: "SESSION_REVOKED",
        module: "usuarios",
        entity: "User",
        entityId: alvo.id,
        changes: [{ field: "sessions", from: sessions, to: 0 }],
      }),
    ]);

    return NextResponse.json({ ok: true, sessions });
  } catch (error) {
    return handleApiError(error);
  }
}
