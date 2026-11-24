/**
 * Comunicados ao cliente SaaS (Feature-053.2). Master com 2FA; o cliente só
 * lê o que chega à central dele. Toda mudança vai para a trilha
 * (`saas.broadcast_changed`), sem o texto do comunicado.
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
} from "@nestjs/common";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { prisma } from "@backend/lib/prisma";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import {
  broadcastCreateSchema,
  broadcastUpdateSchema,
  cancelBroadcast,
  createBroadcast,
  deleteBroadcast,
  listBroadcasts,
  publishBroadcast,
  updateBroadcast,
} from "@backend/lib/saas-client-notifications/broadcast";
import { notificationSummary } from "@backend/lib/saas-client-notifications/summary";

async function trail(userId: string, message: string, broadcastId?: string) {
  await logCommercialEvent({
    tenantId: AGENCY_CRM_TENANT_ID,
    space: AGENCY_CRM_SPACE,
    type: "saas.broadcast_changed",
    message,
    userId,
    metadata: broadcastId ? { broadcastId } : undefined,
  });
}

function checkId(id: string) {
  if (id.length < 5 || id.length > 40) {
    throw new NotFoundError("comunicado inexistente");
  }
}

@Controller("api/painel/saas/comunicados")
export class SaasComunicadosController {
  @Get()
  async listar() {
    await requireMasterAdmin();
    return { items: await listBroadcasts(prisma) };
  }

  @Get("resumo")
  async resumo() {
    await requireMasterAdmin();
    return notificationSummary(prisma);
  }

  @Post()
  async criar(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = broadcastCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(parsed.error.issues[0]?.message ?? "inválido");
    }
    const row = await createBroadcast(prisma, parsed.data, actor.id);
    await trail(actor.id, "Comunicado criado (rascunho).", row.id);
    return row;
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    checkId(id);
    const parsed = broadcastUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(parsed.error.issues[0]?.message ?? "inválido");
    }
    await updateBroadcast(prisma, id, parsed.data, actor.id);
    await trail(actor.id, "Comunicado editado.", id);
    return { ok: true };
  }

  @Post(":id/publicar")
  @HttpCode(200)
  async publicar(@Param("id") id: string) {
    const actor = await requireMasterAdmin();
    checkId(id);
    await publishBroadcast(prisma, id, actor.id);
    await trail(actor.id, "Comunicado publicado.", id);
    return { ok: true };
  }

  @Post(":id/cancelar")
  @HttpCode(200)
  async cancelar(@Param("id") id: string) {
    const actor = await requireMasterAdmin();
    checkId(id);
    await cancelBroadcast(prisma, id, actor.id);
    await trail(actor.id, "Comunicado cancelado.", id);
    return { ok: true };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    const actor = await requireMasterAdmin();
    checkId(id);
    await deleteBroadcast(prisma, id, actor.id);
    await trail(actor.id, "Comunicado excluído.", id);
    return { ok: true };
  }
}
