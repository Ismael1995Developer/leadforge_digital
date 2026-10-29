/**
 * NestJS do domínio jornada (PR 7.7).
 *
 * Controllers finos sobre `lib/jornada` (+ finance e edição de time entry).
 * Relatório financeiro e custo/hora exigem Master; faturável exige admin.
 * Fase 11: reservas Next removidas — Nest é a única borda HTTP deste prefixo.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { z } from "zod";
import { BadRequestError } from "@backend/lib/api";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { requireAdmin, requireMasterAdmin } from "@backend/lib/auth-guard";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { sendEmail } from "@backend/lib/email";
import { getJornadaFinanceReport } from "@backend/lib/jornada/finance/report";
import {
  resolveBillableRate,
  setBillableRate,
  setLaborCostRate,
} from "@backend/lib/jornada/finance/repository";
import {
  setBillableRateSchema,
  setLaborCostRateSchema,
} from "@backend/lib/jornada/finance/validation";
import { getJornada } from "@backend/lib/jornada/repository";
import {
  inferReportKind,
  renderJornadaReportHtml,
  renderJornadaReportText,
  reportSubject,
} from "@backend/lib/jornada/report";
import { getSpace } from "@backend/lib/spaces/config";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { updateTimeEntry } from "@backend/lib/tarefas/repository";
import { editTimeEntrySchema } from "@backend/lib/tarefas/validation";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const relatorioSchema = z.object({
  from: z.string().regex(DATE_RE, "Data inicial inválida"),
  to: z.string().regex(DATE_RE, "Data final inválida"),
  userId: z.string().max(40).optional(),
  to_email: z.string().trim().email("E-mail inválido").max(180),
  personName: z.string().trim().max(120).optional(),
});

@Controller("api/painel/jornada")
export class JornadaController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  @Get()
  async obter(
    @Query("from") from = "",
    @Query("to") to = "",
    @Query("userId") requested = "",
  ) {
    const me = await this.usuarioAutenticado();
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
      throw new BadRequestError(
        "Parâmetros 'from' e 'to' (YYYY-MM-DD) são obrigatórios.",
      );
    }
    const userId = me.role === "admin" ? requested || undefined : me.id;
    const [start, end] = from <= to ? [from, to] : [to, from];
    return { jornada: await getJornada(start, end, userId) };
  }

  @Patch("entry/:id")
  async corrigirEntrada(@Param("id") id: string, @Body() body: unknown) {
    const me = await this.usuarioAutenticado();
    const parsed = editTimeEntrySchema.parse(body ?? {});
    await updateTimeEntry(id, parsed, {
      userId: me.id,
      isAdmin: me.role === "admin",
    });
    return { ok: true };
  }

  @Post("relatorio")
  @HttpCode(200)
  async enviarRelatorio(@Body() body: unknown) {
    const me = await this.usuarioAutenticado();
    const parsed = relatorioSchema.parse(body ?? {});
    const { from, to, userId, to_email, personName } = parsed;
    const [start, end] = from <= to ? [from, to] : [to, from];
    const targetUserId = me.role === "admin" ? userId || undefined : me.id;

    const dto = await getJornada(start, end, targetUserId);
    const spaceName = getSpace(await getActiveSpaceId()).name;
    const meta = {
      personName:
        personName || (targetUserId ? "Colaborador" : `Equipe ${spaceName}`),
      kindLabel: inferReportKind(start, end),
      spaceName,
    };

    const result = await sendEmail({
      to: to_email,
      subject: reportSubject(dto, meta),
      html: renderJornadaReportHtml(dto, meta),
      text: renderJornadaReportText(dto, meta),
      senderProfile: "UPDATES",
    });

    if (!result.success) {
      throw new HttpException(
        result.error || "Não foi possível enviar o e-mail.",
        502,
      );
    }
    return { ok: true };
  }

  @Get("financeiro")
  async financeiro(
    @Query("from") from = "",
    @Query("to") to = "",
    @Query("userId") userId?: string,
  ) {
    await requireMasterAdmin();
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
      throw new BadRequestError(
        "Parâmetros 'from' e 'to' (YYYY-MM-DD) são obrigatórios.",
      );
    }
    const [start, end] = from <= to ? [from, to] : [to, from];
    return {
      report: await getJornadaFinanceReport(start, end, userId),
    };
  }

  @Get("financeiro/faturavel")
  async faturavel() {
    await requireAdmin();
    const space = await getActiveSpaceId();
    const resolved = await resolveBillableRate({ space, at: new Date() });
    const rate =
      resolved && resolved.resolvedScope === "SPACE" ? resolved.rate : null;
    return { rate };
  }

  @Post("financeiro/faturavel")
  @HttpCode(200)
  async definirFaturavel(@Body() body: unknown) {
    const me = await requireAdmin();
    const parsed = setBillableRateSchema.parse(body ?? {});
    const space = await getActiveSpaceId();
    const rate = await setBillableRate({ ...parsed, space }, me.id);
    return { rate };
  }

  @Post("financeiro/custo-hora")
  @HttpCode(200)
  async definirCustoHora(@Body() body: unknown) {
    const me = await requireMasterAdmin();
    const parsed = setLaborCostRateSchema.parse(body ?? {});
    const space = await getActiveSpaceId();
    const rate = await setLaborCostRate({ ...parsed, space }, me.id);
    return { rate };
  }
}
