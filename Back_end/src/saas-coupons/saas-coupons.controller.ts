/**
 * Cupons de desconto de plano do SaaS no painel da agência (Feature-020.4).
 * Administrador Master com 2FA em todas as rotas. Cadastrar, editar, pausar,
 * apagar e simular; nada aqui aplica desconto em cobrança.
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
  createCoupon,
  deleteCoupon,
  listCoupons,
  simulateCoupon,
  updateCoupon,
} from "@backend/lib/saas-coupons/repository";
import {
  couponCreateSchema,
  couponIdSchema,
  couponSimulateSchema,
  couponUpdateSchema,
} from "@backend/lib/saas-coupons/validation";

function idOr404(id: string): string {
  const parsed = couponIdSchema.safeParse(id);
  if (!parsed.success) throw new NotFoundError("cupom inexistente");
  return parsed.data;
}

@Controller("api/painel/saas/cupons")
export class SaasCouponsController {
  @Get()
  async listar() {
    await requireMasterAdmin();
    return { items: await listCoupons(prisma) };
  }

  /** Quanto o cupom abateria hoje com o preço da oferta publicada. */
  @Post("simular")
  @HttpCode(200)
  async simular(@Body() body: unknown) {
    await requireMasterAdmin();
    const parsed = couponSimulateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    return simulateCoupon(prisma, parsed.data);
  }

  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = couponCreateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    return createCoupon(prisma, actor.id, parsed.data);
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const couponId = idOr404(id);
    const parsed = couponUpdateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    return updateCoupon(prisma, actor.id, couponId, parsed.data);
  }

  @Delete(":id")
  @HttpCode(204)
  async apagar(@Param("id") id: string) {
    const actor = await requireMasterAdmin();
    await deleteCoupon(prisma, actor.id, idOr404(id));
  }
}
