/**
 * NestJS do domínio CRM — catálogo (tags, objeções, motivos de perda).
 *
 * Controller fino sobre `lib/crm/catalog`. Leitura exige login; escrita exige
 * `requireTenantAdmin`, como nas rotas Next.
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
} from "@nestjs/common";
import { BadRequestError } from "@backend/lib/api-errors";
import {
  createCatalogItem,
  deleteCatalogItem,
  listCatalogItems,
  updateCatalogItem,
} from "@backend/lib/crm/catalog/repository";
import {
  CRM_CATALOG_KINDS,
  type CrmCatalogKind,
} from "@backend/lib/crm/catalog/types";
import {
  createCatalogItemSchema,
  updateCatalogItemSchema,
} from "@backend/lib/crm/catalog/validation";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { usuarioAutenticado } from "./crm-auth";

@Controller("api/painel/crm/catalogo")
export class CrmCatalogoController {
  /** `?kind=TAG|OBJECTION|LOSS_REASON` (+ `includeInactive=1`). */
  @Get()
  async listar(
    @Query("kind") kind?: string,
    @Query("includeInactive") includeInactive?: string,
  ) {
    await usuarioAutenticado();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    if (!CRM_CATALOG_KINDS.includes(kind as CrmCatalogKind)) {
      throw new BadRequestError("Informe kind=TAG|OBJECTION|LOSS_REASON.");
    }
    const items = await listCatalogItems(
      tenantId,
      space,
      kind as CrmCatalogKind,
      { includeInactive: includeInactive === "1" },
    );
    return { items };
  }

  /** Cria um item de catálogo (admin). */
  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = createCatalogItemSchema.parse(body);
    const item = await createCatalogItem(tenantId, space, parsed);
    return { item };
  }

  /** Editar nome/cor/descrição/ordem/ativo (admin). */
  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = updateCatalogItemSchema.parse(body);
    const item = await updateCatalogItem(tenantId, space, id, parsed);
    return { item };
  }

  /** Bloqueado se objeção/motivo de perda estiver em uso (admin). */
  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    await deleteCatalogItem(tenantId, space, id);
    return { ok: true };
  }
}
