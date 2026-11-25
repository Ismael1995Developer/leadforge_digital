/**
 * Gestão de Módulos. Master com 2FA. A ficha não cobra.
 * Contratar no cliente usa o checkout já existente. O consumo só move cota.
 */

import { Body, Controller, Get, HttpCode, Post, Query } from "@nestjs/common";
import { BadRequestError } from "@backend/lib/api";
import { ConflictError } from "@backend/lib/api-errors";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  ensureMarketplaceDrafts,
  listMarketplaceModules,
  publishMarketplaceModule,
  saveMarketplaceModule,
} from "@backend/lib/saas-marketplace/repository";
import {
  commitUsage,
  UsageConflictError,
  type UsageDb,
} from "@backend/lib/saas-marketplace/usage";
import {
  modulePublishSchema,
  moduleWriteSchema,
  usageCommandSchema,
} from "@backend/lib/saas-marketplace/validation";

@Controller("api/painel/saas/modulos")
export class SaasMarketplaceController {
  @Get()
  async listar(@Query("produto") produto: string) {
    await requireMasterAdmin();
    if (produto !== "erp_juridico" && produto !== "leadforge_flow") {
      throw new BadRequestError("produto inválido");
    }
    return { items: await listMarketplaceModules(prisma, produto) };
  }

  @Post()
  @HttpCode(200)
  async salvar(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = moduleWriteSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(
        parsed.error.issues[0]?.message ?? "dados inválidos",
      );
    }
    return saveMarketplaceModule(prisma, actor.id, parsed.data);
  }

  @Post("publicar")
  @HttpCode(200)
  async publicar(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = modulePublishSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(
        parsed.error.issues[0]?.message ?? "dados inválidos",
      );
    }
    return publishMarketplaceModule(prisma, actor.id, parsed.data);
  }

  @Post("rascunhos-iniciais")
  @HttpCode(200)
  async rascunhos() {
    const actor = await requireMasterAdmin();
    return ensureMarketplaceDrafts(prisma, actor.id, "erp_juridico");
  }

  @Post("consumo")
  @HttpCode(200)
  async consumo(@Body() body: unknown) {
    await requireMasterAdmin();
    const parsed = usageCommandSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(
        parsed.error.issues[0]?.message ?? "dados inválidos",
      );
    }
    const { action, amount, idempotencyKey, ...scope } = parsed.data;
    try {
      return await commitUsage(prisma as unknown as UsageDb, {
        ...scope,
        command: { action, amount, idempotencyKey },
      });
    } catch (error) {
      if (error instanceof UsageConflictError) {
        throw new ConflictError("Cota em atualização. Tente de novo.");
      }
      throw error;
    }
  }
}
