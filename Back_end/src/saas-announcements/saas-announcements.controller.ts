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
  createMaintenance,
  deleteAnnouncement,
  listAnnouncements,
  listMaintenance,
  setMaintenanceActive,
  updateAnnouncement,
  updateMaintenance,
} from "@backend/lib/saas-announcements/repository";
import { withMaintenanceReach } from "@backend/lib/saas-announcements/select";
import {
  announcementCreateSchema,
  announcementIdSchema,
  announcementUpdateSchema,
  maintenanceActiveSchema,
  maintenanceCreateSchema,
  maintenanceUpdateSchema,
} from "@backend/lib/saas-announcements/validation";
import {
  fetchLegisproAnnouncementReceipts,
  readBridgeConfig,
} from "@backend/lib/saas-legispro-bridge/client";

function idOr404(id: string): string {
  const parsed = announcementIdSchema.safeParse(id);
  if (!parsed.success) throw new NotFoundError("anúncio inexistente");
  return parsed.data;
}

@Controller("api/painel/saas/anuncios")
export class SaasAnnouncementsController {
  /* ---------- Feature-064: manutenção programada (só informativa) ---------- */

  /**
   * Avisos com alcance e ciência lidos do LegisPro. Ponte fora do ar não
   * derruba a lista: `reach` vem null e `reachAvailable` false.
   */
  @Get("manutencao")
  async listarManutencao() {
    await requireMasterAdmin();
    const items = await listMaintenance(prisma);
    const receipts = await fetchLegisproAnnouncementReceipts(
      readBridgeConfig(),
      items.map((item) => item.id),
    );
    const counts = receipts.kind === "ok" ? receipts.counts : null;
    return {
      items: withMaintenanceReach(items, counts),
      reachAvailable: counts !== null,
    };
  }

  @Post("manutencao")
  @HttpCode(201)
  async criarManutencao(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = maintenanceCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(parsed.error.issues[0]?.message ?? "inválido");
    }
    return createMaintenance(prisma, actor.id, parsed.data);
  }

  @Patch("manutencao/:id")
  async atualizarManutencao(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const maintenanceId = idOr404(id);
    const parsed = maintenanceUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(parsed.error.issues[0]?.message ?? "inválido");
    }
    return updateMaintenance(prisma, actor.id, maintenanceId, parsed.data);
  }

  /** Liga (true) ou desliga (false). Repetir o mesmo valor não muda nada. */
  @Post("manutencao/:id/ativo")
  @HttpCode(200)
  async ativarManutencao(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const maintenanceId = idOr404(id);
    const parsed = maintenanceActiveSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    return setMaintenanceActive(
      prisma,
      actor.id,
      maintenanceId,
      parsed.data.active,
    );
  }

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
