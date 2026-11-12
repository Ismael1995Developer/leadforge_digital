/**
 * Moderação das ideias do SaaS (Feature-021.5). Master com 2FA. O cliente
 * sugere e vota por `api/flow/ideias`, nunca por aqui.
 */

import { Body, Controller, Get, Param, Patch } from "@nestjs/common";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  ideaModerateSchema,
  listAdminIdeas,
  moderateIdea,
} from "@backend/lib/saas-ideas/repository";

@Controller("api/painel/saas/ideias")
export class SaasIdeasController {
  @Get()
  async listar() {
    await requireMasterAdmin();
    return { items: await listAdminIdeas(prisma) };
  }

  @Patch(":id")
  async moderar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    if (id.length < 5 || id.length > 40) {
      throw new NotFoundError("ideia inexistente");
    }
    const parsed = ideaModerateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    return moderateIdea(prisma, actor.id, id, parsed.data.status);
  }
}
