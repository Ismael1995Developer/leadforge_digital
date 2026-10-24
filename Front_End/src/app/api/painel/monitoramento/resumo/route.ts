/**
 * GET /api/painel/monitoramento/resumo — indicadores e séries do painel.
 *
 * Uma chamada para a aba Visão Geral inteira: número fixo de queries, todas
 * agregadas no banco. A tela não recebe linha de evento nenhuma aqui — para
 * isso existem `/atividades` e `/acessos`, paginados.
 *
 * Tempo ATIVO na plataforma e horas REGISTRADAS em tarefas vêm de fontes
 * diferentes e viajam em campos diferentes, de propósito: são grandezas que
 * não se somam nem se substituem.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import {
  activitiesByDay,
  activitiesByModule,
  activitiesByUser,
} from "@backend/lib/auditoria/repository";
import { accessCountsByDay } from "@backend/lib/monitoramento/access";
import {
  activeTimeByDay,
  listSessions,
  presenceByUser,
} from "@backend/lib/monitoramento/repository";
import { activeDayKey } from "@backend/lib/monitoramento/presence";
import { parseRange } from "@backend/lib/monitoramento/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const range = parseRange(req.nextUrl.searchParams);
    if ("error" in range) {
      return NextResponse.json({ error: range.error }, { status: 400 });
    }
    const { from, to } = range;
    const tenantId = access.tenantId;
    const filtros = {
      tenantId,
      from,
      to,
      userId: req.nextUrl.searchParams.get("usuario") ?? undefined,
      space: req.nextUrl.searchParams.get("espaco") ?? undefined,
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

    return NextResponse.json({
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
        /** Uso da plataforma (estimativa por heartbeat). */
        tempoAtivoSegundos: tempoAtivo.reduce((s, r) => s + r.activeSeconds, 0),
        /** Horas REGISTRADAS em tarefas (cronômetro/Jornada) — outra coisa. */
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
    });
  } catch (error) {
    return handleApiError(error);
  }
}
