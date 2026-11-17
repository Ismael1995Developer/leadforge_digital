/**
 * Indicações e afiliados, pelo painel da agência (Feature-021.6). Master com
 * 2FA. O cliente vê o próprio código por `api/flow/indicacao`, nunca por aqui.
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
} from "@nestjs/common";
import { z } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { ANNOUNCEMENT_OWNER } from "@backend/lib/saas-announcements/owner";
import {
  GROWTH_PRODUCTS,
  listPrograms,
  programUpdateSchema,
  upsertProgram,
} from "@backend/lib/saas-referral/growth";
import {
  affiliateCreateSchema,
  createAffiliate,
  listAdminReferrals,
  setCodeActive,
} from "@backend/lib/saas-referral/repository";

const activeSchema = z.object({ active: z.boolean() }).strict();

@Controller("api/painel/saas/indicacoes")
export class SaasReferralController {
  @Get()
  async listar() {
    await requireMasterAdmin();
    return { items: await listAdminReferrals(prisma) };
  }

  /** Regras de indicação por produto (Feature-038.1). */
  @Get("programas")
  async programas() {
    await requireMasterAdmin();
    return { items: await listPrograms(prisma) };
  }

  @Put("programas/:produto")
  async salvarPrograma(
    @Param("produto") produto: string,
    @Body() body: unknown,
  ) {
    const admin = await requireMasterAdmin();
    if (!(GROWTH_PRODUCTS as readonly string[]).includes(produto)) {
      throw new NotFoundError("produto inexistente");
    }
    const parsed = programUpdateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const program = await upsertProgram(prisma, produto, parsed.data);
    await logCommercialEvent({
      tenantId: ANNOUNCEMENT_OWNER.tenantId,
      space: ANNOUNCEMENT_OWNER.space,
      type: "saas.growth_program_updated",
      message: "Regras de indicação alteradas.",
      metadata: { productKey: produto, actorId: admin.id },
    });
    return program;
  }

  @Post("afiliados")
  @HttpCode(201)
  async criarAfiliado(@Body() body: unknown) {
    await requireMasterAdmin();
    const parsed = affiliateCreateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    return createAffiliate(prisma, parsed.data);
  }

  @Patch(":id")
  async situacao(@Param("id") id: string, @Body() body: unknown) {
    await requireMasterAdmin();
    if (id.length < 5 || id.length > 40) {
      throw new NotFoundError("código inexistente");
    }
    const parsed = activeSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    await setCodeActive(prisma, id, parsed.data.active);
    return { ok: true };
  }
}
