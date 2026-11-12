/**
 * Gestão da base de conhecimento do SaaS (Feature-021.2). Master com 2FA.
 * O cliente lê por `api/flow/ajuda`, nunca por aqui.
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
  createHelpArticle,
  deleteHelpArticle,
  listHelpArticles,
  updateHelpArticle,
} from "@backend/lib/saas-help/repository";
import {
  articleCreateSchema,
  articleIdSchema,
  articleUpdateSchema,
} from "@backend/lib/saas-help/validation";

function idOr404(id: string): string {
  const parsed = articleIdSchema.safeParse(id);
  if (!parsed.success) throw new NotFoundError("artigo inexistente");
  return parsed.data;
}

@Controller("api/painel/saas/ajuda")
export class SaasHelpController {
  @Get()
  async listar() {
    await requireMasterAdmin();
    return { items: await listHelpArticles(prisma) };
  }

  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = articleCreateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    return createHelpArticle(prisma, actor.id, parsed.data);
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await requireMasterAdmin();
    const articleId = idOr404(id);
    const parsed = articleUpdateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    return updateHelpArticle(prisma, articleId, parsed.data);
  }

  @Delete(":id")
  @HttpCode(204)
  async apagar(@Param("id") id: string) {
    await requireMasterAdmin();
    await deleteHelpArticle(prisma, idOr404(id));
  }
}
