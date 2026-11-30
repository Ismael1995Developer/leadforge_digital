/**
 * NestJS do domínio monitoramento (PR 7.5).
 *
 * Controllers finos sobre `lib/monitoramento` + auditoria. Mantém escopo
 * tenant-admin, presença só do próprio usuário e revogação com checagem IDOR.
 * Fase 11: reservas Next removidas — Nest é a única borda HTTP deste prefixo.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { UserAccessKind } from "@prisma/client";
import type { Request } from "express";
import { z } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { UnauthorizedError } from "@backend/lib/api-errors";
import {
  activitiesByDay,
  activitiesByModule,
  activitiesByUser,
  listActivities,
  recordActivity,
} from "@backend/lib/auditoria/repository";
import { readRequestHeader } from "@backend/lib/auth/request-context";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  accessCountsByDay,
  listAccessEvents,
  recordAccess,
} from "@backend/lib/monitoramento/access";
import {
  ensureDeviceId,
  readDeviceId,
} from "@backend/lib/monitoramento/device";
import { activeDayKey } from "@backend/lib/monitoramento/presence";
import {
  activeTimeByDay,
  endSession,
  listSessions,
  presenceByUser,
  recordHeartbeat,
  revokeUserSessions,
} from "@backend/lib/monitoramento/repository";
import { parsePage, parseRange } from "@backend/lib/monitoramento/validation";
import { prisma } from "@backend/lib/prisma";
import { SPACE_IDS } from "@backend/lib/spaces/config";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { resolveClientIp } from "@backend/lib/security/client-ip";

const ACCESS_KINDS = new Set([
  "LOGIN_SUCCESS",
  "LOGIN_FAILED",
  "LOGOUT",
  "SESSION_REVOKED",
]);

const presencaSchema = z
  .object({
    space: z.enum(SPACE_IDS as [string, ...string[]]).optional(),
    ending: z.boolean().optional(),
  })
  .strict();

const revokeSchema = z.object({ userId: z.string().min(1).max(64) }).strict();

function asSearchParams(
  query: Record<string, string | string[] | undefined>,
): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === "string") params.set(key, value);
  }
  return params;
}

/** IP pelo contrato do proxy (SEC-009), nunca pelo que o cliente escreve. */
async function clientIp(): Promise<string | null> {
  const values = new Map<string, string | null>();
  for (const name of ["x-real-ip", "x-forwarded-for", "cf-connecting-ip"]) {
    values.set(name, await readRequestHeader(name));
  }
  return resolveClientIp({ get: (name) => values.get(name) ?? null });
}

@Controller("api/painel/monitoramento")
export class MonitoramentoController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  @Get("resumo")
  async resumo(@Query() query: Record<string, string | undefined>) {
    const access = await requireTenantAdmin();
    const range = parseRange(asSearchParams(query));
    if ("error" in range) throw new BadRequestError(range.error);
    const { from, to } = range;
    const tenantId = access.tenantId;
    const filtros = {
      tenantId,
      from,
      to,
      userId: query.usuario,
      space: query.espaco,
    };

    const [
      usuarios,
      presenca,
      sessoes,
      porDia,
      porModulo,
      porUsuario,
      acessosPorDia,
      tempoAtivo,
      tarefasConcluidas,
      horasTarefas,
    ] = await Promise.all([
      prisma.user.findMany({
        where: {
          OR: [
            { tenantMemberships: { some: { tenantId } } },
            ...(access.master ? [{ tenantMemberships: { none: {} } }] : []),
          ],
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          active: true,
          spaces: true,
          lastLoginAt: true,
        },
        orderBy: { name: "asc" },
      }),
      presenceByUser({ tenantId }),
      listSessions({ tenantId, canSeeIp: true }),
      activitiesByDay(filtros),
      activitiesByModule(filtros),
      activitiesByUser(filtros),
      accessCountsByDay({ tenantId, from, to, kind: "LOGIN_SUCCESS" }),
      activeTimeByDay({
        tenantId,
        from: activeDayKey(from),
        to: activeDayKey(to),
        userId: filtros.userId,
      }),
      prisma.task.count({
        where: {
          tenantId,
          deletedAt: null,
          completedAt: { gte: from, lte: to },
          ...(filtros.space ? { space: filtros.space } : {}),
        },
      }),
      prisma.taskTimeEntry.aggregate({
        where: {
          tenantId,
          startedAt: { gte: from, lte: to },
          ...(filtros.space ? { space: filtros.space } : {}),
        },
        _sum: { seconds: true },
      }),
    ]);

    const online = [...presenca.values()].filter(
      (p) => p.status === "ONLINE",
    ).length;
    const inativos = [...presenca.values()].filter(
      (p) => p.status === "INATIVO",
    ).length;

    return {
      periodo: { from: from.toISOString(), to: to.toISOString() },
      tenant: { id: tenantId, crossTenant: access.crossTenant },
      indicadores: {
        cadastrados: usuarios.length,
        ativos: usuarios.filter((u) => u.active).length,
        inativos: usuarios.filter((u) => !u.active).length,
        online,
        emEspera: inativos,
        offline: Math.max(0, usuarios.length - online - inativos),
        sessoesAtivas: sessoes.length,
        tarefasConcluidas,
        tempoAtivoSegundos: tempoAtivo.reduce((s, r) => s + r.activeSeconds, 0),
        horasTarefasSegundos: horasTarefas._sum.seconds ?? 0,
      },
      usuarios: usuarios.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        active: u.active,
        spaces: u.spaces,
        lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
        presence: presenca.get(u.id) ?? {
          userId: u.id,
          status: "OFFLINE" as const,
          lastSeenAt: null,
          devices: 0,
        },
      })),
      series: {
        atividadesPorDia: porDia,
        atividadesPorModulo: porModulo,
        atividadesPorUsuario: porUsuario,
        acessosPorDia,
        tempoAtivoPorDia: tempoAtivo,
      },
    };
  }

  @Get("atividades")
  async atividades(@Query() query: Record<string, string | undefined>) {
    const access = await requireTenantAdmin();
    const params = asSearchParams(query);
    const range = parseRange(params);
    if ("error" in range) throw new BadRequestError(range.error);
    const { page, pageSize } = parsePage(params);
    return listActivities({
      tenantId: access.tenantId,
      from: range.from,
      to: range.to,
      userId: query.usuario,
      space: query.espaco,
      module: query.modulo,
      type: query.evento,
      result: query.resultado,
      page,
      pageSize,
    });
  }

  @Get("acessos")
  async acessos(@Query() query: Record<string, string | undefined>) {
    const access = await requireTenantAdmin();
    const params = asSearchParams(query);
    const range = parseRange(params);
    if ("error" in range) throw new BadRequestError(range.error);
    const { page, pageSize } = parsePage(params);
    const kindRaw = query.tipo;
    return listAccessEvents({
      tenantId: access.tenantId,
      from: range.from,
      to: range.to,
      userId: query.usuario,
      kind:
        kindRaw && ACCESS_KINDS.has(kindRaw)
          ? (kindRaw as UserAccessKind)
          : undefined,
      canSeeIp: true,
      page,
      pageSize,
    });
  }

  @Post("presenca")
  @HttpCode(200)
  async presenca(@Body() body: unknown, @Req() req: Request) {
    const user = await this.usuarioAutenticado();
    const tenantId = await getCurrentTenantId();
    const deviceId = await ensureDeviceId();
    const parsed = presencaSchema.parse(body ?? {});

    if (parsed.ending) {
      await endSession({ tenantId, userId: user.id, deviceId });
      return { ok: true };
    }

    return recordHeartbeat({
      tenantId,
      userId: user.id,
      deviceId,
      space: parsed.space ?? null,
      userAgent: req.get("user-agent") ?? null,
      ip: await clientIp(),
    });
  }

  @Get("sessoes")
  async sessoes(@Query() query: Record<string, string | undefined>) {
    const deviceId = await readDeviceId();
    const minhas = query.minhas === "1";

    if (minhas) {
      const user = await this.usuarioAutenticado();
      const tenantId = await getCurrentTenantId();
      return {
        sessions: await listSessions({
          tenantId,
          userId: user.id,
          canSeeIp: true,
          currentDeviceId: deviceId,
        }),
      };
    }

    const access = await requireTenantAdmin();
    return {
      sessions: await listSessions({
        tenantId: access.tenantId,
        userId: query.usuario,
        canSeeIp: true,
        currentDeviceId: deviceId,
      }),
    };
  }

  @Post("sessoes")
  @HttpCode(200)
  async revogarSessoes(@Body() body: unknown) {
    const access = await requireTenantAdmin();
    const parsed = revokeSchema.parse(body ?? {});

    const alvo = await prisma.user.findFirst({
      where: {
        id: parsed.userId,
        OR: [
          { tenantMemberships: { some: { tenantId: access.tenantId } } },
          ...(access.master ? [{ id: parsed.userId }] : []),
        ],
      },
      select: { id: true, name: true },
    });
    if (!alvo) {
      throw new NotFoundError("Usuário não encontrado neste tenant.");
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
        ip: await clientIp(),
        userAgent: await readRequestHeader("user-agent"),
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

    return { ok: true, sessions };
  }
}
