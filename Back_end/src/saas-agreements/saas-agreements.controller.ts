/**
 * Convênios do SaaS no painel da agência (Feature-078). Administrador Master
 * com 2FA em todas as rotas. OAB e CPF digitados aqui só são comparados com o
 * HMAC gravado: não são guardados nem devolvidos (por isso vão no corpo de um
 * POST, nunca na URL).
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import type { ZodType } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  approveRedemption,
  checkRedemption,
  createAgreement,
  listAgreements,
  listRedemptions,
  rejectRedemption,
  setRedemptionBenefit,
  updateAgreement,
} from "@backend/lib/saas-agreements/admin";
import {
  agreementCreateSchema,
  agreementUpdateSchema,
  redemptionBenefitSchema,
  redemptionCheckSchema,
  redemptionFilterSchema,
  redemptionRejectSchema,
} from "@backend/lib/saas-agreements/validation";

function idOr404(id: string): string {
  if (!/^[a-z0-9]{20,32}$/.test(id)) throw new NotFoundError("inexistente");
  return id;
}

function parse<T>(schema: ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestError(
      parsed.error.issues.find((i) => i.code === "custom")?.message ??
        "dados inválidos",
    );
  }
  return parsed.data;
}

@Controller("api/painel/saas/convenios")
export class SaasAgreementsController {
  @Get()
  async listar() {
    await requireMasterAdmin();
    return listAgreements(prisma);
  }

  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    return createAgreement(
      prisma,
      actor.id,
      parse(agreementCreateSchema, body),
    );
  }

  @Get("adesoes")
  async adesoes(@Query() query: unknown) {
    await requireMasterAdmin();
    return {
      items: await listRedemptions(
        prisma,
        parse(redemptionFilterSchema, query),
      ),
    };
  }

  /** O número achado no cadastro oficial confere com o que o cliente informou? */
  @Post("adesoes/:id/conferir")
  @HttpCode(200)
  async conferir(@Param("id") id: string, @Body() body: unknown) {
    await requireMasterAdmin();
    return checkRedemption(
      prisma,
      idOr404(id),
      parse(redemptionCheckSchema, body),
    );
  }

  @Post("adesoes/:id/aprovar")
  @HttpCode(200)
  async aprovar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    return approveRedemption(
      prisma,
      actor.id,
      idOr404(id),
      parse(redemptionCheckSchema, body),
    );
  }

  @Post("adesoes/:id/rejeitar")
  @HttpCode(200)
  async rejeitar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const { reason } = parse(redemptionRejectSchema, body);
    return rejectRedemption(prisma, actor.id, idOr404(id), reason);
  }

  @Post("adesoes/:id/beneficio")
  @HttpCode(200)
  async beneficio(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    return setRedemptionBenefit(
      prisma,
      actor.id,
      idOr404(id),
      parse(redemptionBenefitSchema, body),
    );
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    return updateAgreement(
      prisma,
      actor.id,
      idOr404(id),
      parse(agreementUpdateSchema, body),
    );
  }
}
