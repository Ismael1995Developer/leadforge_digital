/**
 * Consulta do catálogo SaaS. Só GET. Administrador Master.
 * O relógio do direito é o do servidor. Não publica versão nem grava concessão.
 */

import { Controller, Get, Param, Query } from "@nestjs/common";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { SaasCatalogError } from "@backend/lib/saas-catalog/publication";
import {
  getOrganizationAdminView,
  listCatalog,
  listOrganizations,
} from "@backend/lib/saas-catalog/repository";
import {
  organizationIdSchema,
  organizationListQuerySchema,
} from "@backend/lib/saas-catalog/validation";

@Controller("api/painel/saas")
export class SaasCatalogController {
  @Get("catalogo")
  async catalogo() {
    await requireMasterAdmin();
    return listCatalog(prisma);
  }

  @Get("organizacoes")
  async organizacoes(@Query() query: Record<string, unknown>) {
    await requireMasterAdmin();
    const parsed = organizationListQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestError("parâmetros inválidos");
    }
    return listOrganizations(prisma, parsed.data);
  }

  @Get("organizacoes/:id")
  async detalhe(@Param("id") id: string) {
    await requireMasterAdmin();
    const parsed = organizationIdSchema.safeParse(id);
    if (!parsed.success) {
      throw new NotFoundError("organização inexistente");
    }
    try {
      return await getOrganizationAdminView(prisma, parsed.data, new Date());
    } catch (error) {
      if (error instanceof SaasCatalogError && error.code === "NOT_FOUND") {
        throw new NotFoundError("organização inexistente");
      }
      throw error;
    }
  }
}
