/**
 * Indicações e afiliados, pelo painel da agência (Feature-021.6). Master com
 * 2FA. O cliente vê o próprio código por `api/flow/indicacao`, nunca por aqui.
 */

import {
  Body,
  Delete,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import { z } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { ANNOUNCEMENT_OWNER } from "@backend/lib/saas-announcements/owner";
import {
  DEMO_MAX_DAYS,
  grantAffiliateDemo,
  revokeAffiliateDemo,
} from "@backend/lib/saas-referral/demo";
import {
  GROWTH_PRODUCTS,
  listPrograms,
  programUpdateSchema,
  upsertProgram,
} from "@backend/lib/saas-referral/growth";
import {
  growthResults,
  parseWindowDays,
} from "@backend/lib/saas-referral/results";
import {
  listCommissions,
  markCommissionPaid,
} from "@backend/lib/saas-referral/rewards";
import {
  affiliateCreateSchema,
  affiliateUpdateSchema,
  createAffiliate,
  updateAffiliate,
  listAffiliates,
  listAdminReferrals,
  setCodeActive,
} from "@backend/lib/saas-referral/repository";

const demoGrantSchema = z
  .object({ days: z.number().int().min(1).max(DEMO_MAX_DAYS).optional() })
  .strict();

const paySchema = z
  .object({ note: z.string().trim().max(200).nullable().optional() })
  .strict();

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

  /** Funil, custo e resultados do Crescimento na janela (Feature-038.5). */
  @Get("resultados")
  async resultados(@Query("dias") dias?: string) {
    await requireMasterAdmin();
    return growthResults(prisma, parseWindowDays(dias));
  }

  /** Comissões de afiliado (Feature-038.2): o pagamento é manual, só se registra. */
  @Get("comissoes")
  async comissoes() {
    await requireMasterAdmin();
    return { items: await listCommissions(prisma) };
  }

  @Post("comissoes/:id/pagar")
  @HttpCode(200)
  async pagarComissao(@Param("id") id: string, @Body() body: unknown) {
    const admin = await requireMasterAdmin();
    if (id.length < 5 || id.length > 40) {
      throw new NotFoundError("comissão inexistente");
    }
    const parsed = paySchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    await markCommissionPaid(prisma, id, admin.id, parsed.data.note ?? null);
    await logCommercialEvent({
      tenantId: ANNOUNCEMENT_OWNER.tenantId,
      space: ANNOUNCEMENT_OWNER.space,
      type: "saas.affiliate_commission_paid",
      message: "Comissão de afiliado marcada como paga.",
      metadata: { commissionId: id, actorId: admin.id },
    });
    return { ok: true };
  }

  /**
   * Feature-047.4: libera a demonstração do LegisPro para o afiliado. O token
   * do link volta UMA vez (a tela monta o link); liberar de novo revoga o
   * anterior.
   */
  @Post("afiliados/:id/demo")
  @HttpCode(201)
  async liberarDemo(@Param("id") id: string, @Body() body: unknown) {
    const admin = await requireMasterAdmin();
    if (id.length < 5 || id.length > 40) {
      throw new NotFoundError("afiliado inexistente");
    }
    const parsed = demoGrantSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const result = await grantAffiliateDemo(prisma, {
      codeId: id,
      actorId: admin.id,
      days: parsed.data.days,
    });
    await logCommercialEvent({
      tenantId: ANNOUNCEMENT_OWNER.tenantId,
      space: ANNOUNCEMENT_OWNER.space,
      type: "saas.affiliate_demo_granted",
      message: "Demonstração do LegisPro liberada para afiliado.",
      metadata: { codeId: id, actorId: admin.id, expiresAt: result.expiresAt },
    });
    return result;
  }

  @Delete("afiliados/:id/demo")
  async revogarDemo(@Param("id") id: string) {
    const admin = await requireMasterAdmin();
    if (id.length < 5 || id.length > 40) {
      throw new NotFoundError("afiliado inexistente");
    }
    const revoked = await revokeAffiliateDemo(prisma, { codeId: id });
    await logCommercialEvent({
      tenantId: ANNOUNCEMENT_OWNER.tenantId,
      space: ANNOUNCEMENT_OWNER.space,
      type: "saas.affiliate_demo_revoked",
      message: "Demonstração do LegisPro revogada para afiliado.",
      metadata: { codeId: id, actorId: admin.id, revoked },
    });
    return { ok: true, revoked };
  }

  /** Feature-047.3: aba Afiliação (campanha, funil e ganhos de cada um). */
  @Get("afiliados")
  async afiliados() {
    await requireMasterAdmin();
    return { items: await listAffiliates(prisma) };
  }

  @Post("afiliados")
  @HttpCode(201)
  async criarAfiliado(@Body() body: unknown) {
    await requireMasterAdmin();
    const parsed = affiliateCreateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    return createAffiliate(prisma, parsed.data);
  }

  /** Feature-047: campanha (e nome/e-mail) do afiliado. */
  @Patch("afiliados/:id")
  async editarAfiliado(@Param("id") id: string, @Body() body: unknown) {
    await requireMasterAdmin();
    if (id.length < 5 || id.length > 40) {
      throw new NotFoundError("afiliado inexistente");
    }
    const parsed = affiliateUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(
        parsed.error.issues[0]?.message ?? "dados inválidos",
      );
    }
    await updateAffiliate(prisma, id, parsed.data);
    return { ok: true };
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
