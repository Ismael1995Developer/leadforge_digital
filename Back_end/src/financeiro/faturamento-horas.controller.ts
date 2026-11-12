/**
 * NestJS do domínio financeiro — faturamento por horas (Fase 9).
 *
 * Controller fino sobre `lib/faturamento-horas/*`. Cobre todos os endpoints
 * de `api/painel/financeiro/faturamento-horas/**`.
 *
 * Ordem das rotas: estáticas (`configuracao`, `previa`, `projetos`,
 * `relatorios`, `resumo`) ANTES de `:id`.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { requireFinance } from "@backend/lib/financeiro/authz";
import { recordActivity } from "@backend/lib/auditoria/repository";
import {
  actorOf,
  cancelBillingRun,
  createBillingRun,
  finalizeBillingRun,
  getBillingRun,
  getDefaultHourlyRates,
  getMonthlyAutoInvoiceSetting,
  getMonthlyDraftSetting,
  hourlyBillingScope,
  invoiceBillingRun,
  listBillingRuns,
  previewBillingRun,
  recalculateBillingRun,
  setDefaultHourlyRates,
  setMonthlyCloseSetting,
} from "@backend/lib/faturamento-horas/repository";
import {
  listProjectBilling,
  setProjectBillingModel,
  setTaskAdditionalBilling,
} from "@backend/lib/faturamento-horas/billing-model";
import { getHourlyReport } from "@backend/lib/faturamento-horas/reports";
import {
  billingRunTable,
  buildExportFile,
  reportTable,
} from "@backend/lib/faturamento-horas/export";
import { loadBillingRunFinance } from "@backend/lib/faturamento-horas/statement-repository";
import {
  listClientStatementSends,
  sendClientStatement,
} from "@backend/lib/faturamento-horas/statement-send";
import { getHourlyDashboardCards } from "@backend/lib/faturamento-horas/reports";
import {
  billingRunInputSchema,
  billingRunListSchema,
  cancelBillingRunSchema,
  exportFormatSchema,
  hourlyBillingSettingsSchema,
  invoiceBillingRunSchema,
  projectBillingListSchema,
  projectBillingModelSchema,
  reportFiltersSchema,
  reportSectionSchema,
  sendStatementSchema,
  taskAdditionalBillingSchema,
} from "@backend/lib/faturamento-horas/validation";

type Query_ = Record<string, unknown>;

@Controller("api/painel/financeiro/faturamento-horas")
export class FaturamentoHorasController {
  // ── Coleção ────────────────────────────────────────────────────────

  @Get()
  async listar(@Query() query: Query_) {
    const access = await requireFinance("read");
    const filters = billingRunListSchema.parse(query);
    const runs = await listBillingRuns(hourlyBillingScope(access), filters);
    return { runs };
  }

  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    const access = await requireFinance("write");
    const input = billingRunInputSchema.parse(body);
    const run = await createBillingRun(
      hourlyBillingScope(access),
      input,
      actorOf(access),
    );
    return { run };
  }

  // ── Estáticas: ANTES de :id ────────────────────────────────────────

  @Get("configuracao")
  async lerConfiguracao() {
    const access = await requireFinance("read");
    const scope = hourlyBillingScope(access);
    const [monthlyDraft, monthlyAutoInvoice, rates] = await Promise.all([
      getMonthlyDraftSetting(scope),
      getMonthlyAutoInvoiceSetting(scope),
      getDefaultHourlyRates(scope),
    ]);
    return { monthlyDraft, monthlyAutoInvoice, ...rates };
  }

  @Put("configuracao")
  async atualizarConfiguracao(@Body() body: unknown) {
    const access = await requireFinance("write");
    const input = hourlyBillingSettingsSchema.parse(body);
    const scope = hourlyBillingScope(access);
    const actor = actorOf(access);
    if (input.enabled !== undefined || input.autoInvoice !== undefined) {
      await setMonthlyCloseSetting(scope, actor, {
        draft: input.enabled,
        autoInvoice: input.autoInvoice,
      });
    }
    if (
      input.projectHourlyRateCents !== undefined ||
      input.ticketHourlyRateCents !== undefined
    ) {
      await setDefaultHourlyRates(scope, actor, {
        projectHourlyRateCents: input.projectHourlyRateCents,
        ticketHourlyRateCents: input.ticketHourlyRateCents,
      });
    }
    const [monthlyDraft, monthlyAutoInvoice, rates] = await Promise.all([
      getMonthlyDraftSetting(scope),
      getMonthlyAutoInvoiceSetting(scope),
      getDefaultHourlyRates(scope),
    ]);
    return { monthlyDraft, monthlyAutoInvoice, ...rates };
  }

  @Post("previa")
  @HttpCode(200)
  async previa(@Body() body: unknown) {
    const access = await requireFinance("read");
    const input = billingRunInputSchema.parse(body);
    const preview = await previewBillingRun(hourlyBillingScope(access), input);
    return { preview };
  }

  @Get("projetos")
  async listarProjetos(@Query() query: Query_) {
    const access = await requireFinance("read");
    const { clientId } = projectBillingListSchema.parse(query);
    const projects = await listProjectBilling(
      hourlyBillingScope(access),
      clientId,
    );
    return { projects };
  }

  @Patch("projetos/:id")
  async atualizarProjeto(@Param("id") id: string, @Body() body: unknown) {
    const access = await requireFinance("write");
    const { billingModel } = projectBillingModelSchema.parse(body);
    const project = await setProjectBillingModel(
      hourlyBillingScope(access),
      actorOf(access),
      id,
      billingModel,
    );
    return { project };
  }

  @Patch("projetos/:id/tarefas/:taskId")
  async atualizarTarefa(
    @Param("id") id: string,
    @Param("taskId") taskId: string,
    @Body() body: unknown,
  ) {
    const access = await requireFinance("write");
    const { authorized } = taskAdditionalBillingSchema.parse(body);
    const task = await setTaskAdditionalBilling(
      hourlyBillingScope(access),
      actorOf(access),
      id,
      taskId,
      authorized,
    );
    return { task };
  }

  @Get("relatorios")
  async relatorios(@Query() query: Query_) {
    const access = await requireFinance("read");
    const filters = reportFiltersSchema.parse(query);
    const report = await getHourlyReport(hourlyBillingScope(access), filters);
    return { report };
  }

  @Get("relatorios/exportar")
  async exportarRelatorio(@Query() query: Query_, @Res() res: Response) {
    const access = await requireFinance("read");
    const { secao, formato, ...rest } = query as Record<string, string>;
    const section = reportSectionSchema.parse(secao);
    const format = exportFormatSchema.parse(formato || undefined);
    const filters = reportFiltersSchema.parse(rest);
    const report = await getHourlyReport(hourlyBillingScope(access), filters);
    const file = buildExportFile(
      reportTable(report, section),
      format,
      `relatorio-${section}-${report.periodStartDate}-${report.periodEndDate}`,
      section,
    );
    await recordActivity({
      tenantId: access.tenantId,
      userId: access.user.id,
      actorName: access.user.name,
      space: access.space.id,
      type: "REPORT_EXPORTED",
      module: "financeiro",
      entity: "HourlyReport",
      changes: [
        { field: "secao", from: null, to: section },
        { field: "formato", from: null, to: format },
        {
          field: "periodo",
          from: null,
          to: `${report.periodStartDate}..${report.periodEndDate}`,
        },
      ],
    });
    // Envio direto dos bytes: `StreamableFile` falha no `instanceof` quando o
    // Nest 12 (ESM) roda sob `tsx` (CJS) e sai serializado em JSON (Bug-026).
    res
      .set({
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${file.fileName}"`,
        "Cache-Control": "no-store, private",
      })
      .send(
        file.body instanceof Buffer
          ? file.body
          : Buffer.from(file.body as ArrayBuffer),
      );
  }

  @Get("resumo")
  async resumo() {
    const access = await requireFinance("read");
    const scope = hourlyBillingScope(access);
    const [cards, monthlyDraft, monthlyAutoInvoice] = await Promise.all([
      getHourlyDashboardCards(scope),
      getMonthlyDraftSetting(scope),
      getMonthlyAutoInvoiceSetting(scope),
    ]);
    return {
      cards,
      monthlyDraft,
      monthlyAutoInvoice,
      supported: access.space.clientScope !== "NONE",
    };
  }

  // ── Fechamento por :id ─────────────────────────────────────────────

  @Get(":id")
  async ler(@Param("id") id: string) {
    const access = await requireFinance("read");
    const scope = hourlyBillingScope(access);
    const run = await getBillingRun(scope, id);
    const finance = await loadBillingRunFinance(scope, run);
    return { run, finance };
  }

  @Post(":id/cancelar")
  @HttpCode(200)
  async cancelar(@Param("id") id: string, @Body() body: unknown) {
    const access = await requireFinance("write");
    const { reason } = cancelBillingRunSchema.parse(body ?? {});
    const run = await cancelBillingRun(
      hourlyBillingScope(access),
      id,
      actorOf(access),
      reason,
    );
    return { run };
  }

  @Post(":id/cobranca")
  @HttpCode(200)
  async cobranca(@Param("id") id: string, @Body() body: unknown) {
    const access = await requireFinance("write");
    const input = invoiceBillingRunSchema.parse(body);
    const run = await invoiceBillingRun(
      hourlyBillingScope(access),
      id,
      actorOf(access),
      input,
    );
    return { run };
  }

  @Get(":id/exportar")
  async exportar(
    @Param("id") id: string,
    @Query("formato") formatoParam: string | undefined,
    @Res() res: Response,
  ) {
    const access = await requireFinance("read");
    const format = exportFormatSchema.parse(formatoParam ?? undefined);
    const run = await getBillingRun(hourlyBillingScope(access), id);
    const file = buildExportFile(
      billingRunTable(run),
      format,
      `fechamento-${run.periodStartDate}-${run.periodEndDate}-${run.id.slice(-6)}`,
      "Fechamento",
    );
    await recordActivity({
      tenantId: access.tenantId,
      userId: access.user.id,
      actorName: access.user.name,
      space: access.space.id,
      type: "REPORT_EXPORTED",
      module: "financeiro",
      entity: "BillingRun",
      entityId: run.id,
      changes: [{ field: "formato", from: null, to: format }],
    });
    // Envio direto dos bytes (Bug-026: `StreamableFile` sai em JSON no tsx).
    res
      .set({
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${file.fileName}"`,
        "Cache-Control": "no-store, private",
      })
      .send(
        file.body instanceof Buffer
          ? file.body
          : Buffer.from(file.body as ArrayBuffer),
      );
  }

  @Post(":id/finalizar")
  @HttpCode(200)
  async finalizar(@Param("id") id: string) {
    const access = await requireFinance("write");
    const run = await finalizeBillingRun(
      hourlyBillingScope(access),
      id,
      actorOf(access),
    );
    return { run };
  }

  @Post(":id/recalcular")
  @HttpCode(200)
  async recalcular(@Param("id") id: string) {
    const access = await requireFinance("write");
    const run = await recalculateBillingRun(
      hourlyBillingScope(access),
      id,
      actorOf(access),
    );
    return { run };
  }

  @Get(":id/relatorio")
  async lerRelatorio(@Param("id") id: string) {
    const access = await requireFinance("read");
    const sends = await listClientStatementSends(
      hourlyBillingScope(access),
      id,
    );
    return sends;
  }

  @Post(":id/relatorio")
  @HttpCode(200)
  async enviarRelatorio(@Param("id") id: string, @Body() body: unknown) {
    const access = await requireFinance("write");
    const input = sendStatementSchema.parse(body);
    const result = await sendClientStatement(
      hourlyBillingScope(access),
      id,
      actorOf(access),
      input,
    );
    return result;
  }
}
