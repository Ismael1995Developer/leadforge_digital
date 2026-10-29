/**
 * NestJS do domínio observabilidade (PR 7.9) — fecha a Fase 7.
 *
 * Controllers finos sobre `lib/observability`. Exclusivo de Administrador
 * Master. Fase 11: reservas Next removidas — Nest é a única borda HTTP deste prefixo.
 */

import { Controller, Get, Param, Query, StreamableFile } from "@nestjs/common";
import { NotFoundError } from "@backend/lib/api";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { exportLogs } from "@backend/lib/observability/exportLogs";
import {
  exportTechnicalLogsFromDb,
  getTechnicalLogDetail,
  listTechnicalLogs,
} from "@backend/lib/observability/repository";
import type { LogLevel } from "@backend/lib/observability/types";

function numberParam(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

@Controller("api/painel/observabilidade")
export class ObservabilidadeController {
  @Get("logs")
  async listar(
    @Query("level") level?: string,
    @Query("scope") scope?: string,
    @Query("action") action?: string,
    @Query("requestId") requestId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("message") message?: string,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string,
  ) {
    await requireMasterAdmin();
    return listTechnicalLogs({
      level: level ?? undefined,
      scope: scope ?? undefined,
      action: action ?? undefined,
      requestId: requestId ?? undefined,
      from: from ?? undefined,
      to: to ?? undefined,
      message: message ?? undefined,
      page: numberParam(page),
      pageSize: numberParam(pageSize),
    });
  }

  @Get("logs/export")
  async exportar(
    @Query("source") source?: string,
    @Query("from") from = "",
    @Query("to") to = "",
    @Query("level") level?: string,
    @Query("scope") scope?: string,
    @Query("action") action?: string,
    @Query("requestId") requestId?: string,
    @Query("message") message?: string,
  ) {
    await requireMasterAdmin();
    const levelTyped = level as LogLevel | undefined;

    const result =
      source === "db"
        ? await exportTechnicalLogsFromDb({
            from: from || undefined,
            to: to || undefined,
            level: levelTyped,
            scope,
            action,
            requestId,
            message,
          })
        : await exportLogs({ from, to, level: levelTyped, scope });

    return new StreamableFile(Buffer.from(result.content, "utf8"), {
      type: result.contentType,
      disposition: `attachment; filename="${result.filename}"`,
    });
  }

  @Get("logs/:id")
  async detalhe(@Param("id") id: string) {
    await requireMasterAdmin();
    const log = await getTechnicalLogDetail(id);
    if (!log) throw new NotFoundError("Log técnico não encontrado.");
    return { log };
  }
}
