/**
 * Lista de espera SaaS (Feature-055.3): listas, inscritos, convite em lote e
 * exportação. Só Master com 2FA. Dado pessoal dos inscritos não vai para log
 * nem trilha; a exportação grava só o formato e o filtro.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { buildExportFile } from "@backend/lib/faturamento-horas/export";
import { prisma } from "@backend/lib/prisma";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import {
  createWaitlist,
  deleteWaitlist,
  entriesQuerySchema,
  exportEntriesTable,
  inviteBatch,
  inviteSchema,
  listEntries,
  listWaitlists,
  updateWaitlist,
  waitlistCreateSchema,
  waitlistUpdateSchema,
} from "@backend/lib/saas-waitlist/admin";
import { sendInviteEmails } from "@backend/lib/saas-waitlist/invite-mail";

async function trail(userId: string, message: string, listId?: string) {
  await logCommercialEvent({
    tenantId: AGENCY_CRM_TENANT_ID,
    space: AGENCY_CRM_SPACE,
    type: "saas.waitlist_changed",
    message,
    userId,
    metadata: listId ? { waitlistId: listId } : undefined,
  });
}

function checkId(id: string) {
  if (id.length < 5 || id.length > 40) {
    throw new NotFoundError("lista inexistente");
  }
}

function firstIssue(error: { issues: Array<{ message: string }> }) {
  return new BadRequestError(error.issues[0]?.message ?? "dados inválidos");
}

function filters(query: Record<string, unknown>) {
  return {
    ...(query.situacao ? { status: query.situacao } : {}),
    ...(query.interesse ? { interest: query.interesse } : {}),
  };
}

@Controller("api/painel/saas/lista-espera")
export class SaasListaEsperaController {
  @Get()
  async listar() {
    await requireMasterAdmin();
    return { items: await listWaitlists(prisma) };
  }

  @Post()
  async criar(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = waitlistCreateSchema.safeParse(body);
    if (!parsed.success) throw firstIssue(parsed.error);
    const row = await createWaitlist(prisma, parsed.data, actor.id);
    await trail(actor.id, "Lista de espera criada (rascunho).", row.id);
    return row;
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    checkId(id);
    const parsed = waitlistUpdateSchema.safeParse(body);
    if (!parsed.success) throw firstIssue(parsed.error);
    await updateWaitlist(prisma, id, parsed.data);
    await trail(actor.id, "Lista de espera atualizada.", id);
    return { ok: true };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    const actor = await requireMasterAdmin();
    checkId(id);
    await deleteWaitlist(prisma, id);
    await trail(actor.id, "Lista de espera excluída.", id);
    return { ok: true };
  }

  @Get(":id/inscritos")
  async inscritos(
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
  ) {
    await requireMasterAdmin();
    checkId(id);
    const parsed = entriesQuerySchema.safeParse({
      ...filters(query),
      ...(query.pagina ? { page: query.pagina } : {}),
    });
    if (!parsed.success) throw new BadRequestError("filtro inválido");
    return listEntries(prisma, id, parsed.data);
  }

  @Get(":id/exportar")
  async exportar(
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ) {
    const actor = await requireMasterAdmin();
    checkId(id);
    const parsed = entriesQuerySchema
      .partial({ page: true })
      .safeParse(filters(query));
    if (!parsed.success) throw new BadRequestError("filtro inválido");
    const format = query.formato === "xlsx" ? "xlsx" : "csv";
    const file = buildExportFile(
      await exportEntriesTable(prisma, id, parsed.data),
      format,
      "lista-de-espera",
      "Inscritos",
    );
    await recordActivity({
      tenantId: AGENCY_CRM_TENANT_ID,
      userId: actor.id,
      actorName: actor.name,
      space: AGENCY_CRM_SPACE,
      type: "REPORT_EXPORTED",
      module: "relatorios",
      entity: "SaasWaitlist",
      entityId: id,
      changes: [{ field: "formato", from: null, to: format }],
    });
    res
      .set({
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${file.fileName}"`,
        "Cache-Control": "no-store, private",
      })
      .send(Buffer.from(file.body as ArrayBuffer));
  }

  @Post(":id/convidar")
  @HttpCode(200)
  async convidar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    checkId(id);
    const parsed = inviteSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const result = await inviteBatch(prisma, id, parsed.data, actor.id);
    await trail(
      actor.id,
      `Convite em lote registrado (${result.invited} pessoa(s)).`,
      id,
    );
    return result;
  }

  /** Botão manual: envia o e-mail do convite aos convidados do lote (1 vez por pessoa). */
  @Post(":id/lotes/:batchId/enviar-emails")
  @HttpCode(200)
  async enviarEmails(
    @Param("id") id: string,
    @Param("batchId") batchId: string,
  ) {
    const actor = await requireMasterAdmin();
    checkId(id);
    checkId(batchId);
    const result = await sendInviteEmails(prisma, id, batchId);
    await trail(
      actor.id,
      `E-mails do convite enviados (${result.sent} enviado(s), ${result.failed} com falha).`,
      id,
    );
    return result;
  }
}
