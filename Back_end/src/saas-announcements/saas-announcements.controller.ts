/**
 * Gestão dos anúncios do SaaS no painel da agência (Feature-019.6).
 * Administrador Master com 2FA em todas as rotas. O cliente SaaS lê e dispensa
 * pelas rotas Next `api/flow/anuncios`, nunca por aqui.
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
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  announcementStats,
  createAnnouncement,
  deleteAnnouncement,
  listAnnouncements,
  updateAnnouncement,
} from "@backend/lib/saas-announcements/repository";
import {
  announcementCreateSchema,
  announcementIdSchema,
  announcementUpdateSchema,
} from "@backend/lib/saas-announcements/validation";

function idOr404(id: string): string {
  const parsed = announcementIdSchema.safeParse(id);
  if (!parsed.success) throw new NotFoundError("anúncio inexistente");
  return parsed.data;
}

@Controller("api/painel/saas/anuncios")
export class SaasAnnouncementsController {
  @Get()
  async listar() {
    await requireMasterAdmin();
    return { items: await listAnnouncements(prisma) };
  }

  /** Impressões e cliques dos últimos 30 dias, por anúncio (Feature-038.4). */
  @Get("metricas")
  async metricas() {
    await requireMasterAdmin();
    return { items: await announcementStats(prisma) };
  }

  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = announcementCreateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    return createAnnouncement(prisma, actor.id, parsed.data);
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const announcementId = idOr404(id);
    const parsed = announcementUpdateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    return updateAnnouncement(prisma, actor.id, announcementId, parsed.data);
  }

  @Delete(":id")
  @HttpCode(204)
  async apagar(@Param("id") id: string) {
    const actor = await requireMasterAdmin();
    await deleteAnnouncement(prisma, actor.id, idOr404(id));
  }
}
