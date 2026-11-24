/**
 * Experiência do Cliente (Feature-057.3): visão geral e recuperação. Só Master
 * com 2FA. Toda mudança de regra entra na trilha (`saas.recovery_changed`). O
 * canal da recuperação é INTERNO; nada sai por e-mail, WhatsApp ou Telegram.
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
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { prisma } from "@backend/lib/prisma";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import { experienceOverview } from "@backend/lib/saas-experience/overview";
import { REASON_LABEL } from "@backend/lib/saas-recovery/detect";
import {
  createRule,
  deleteRule,
  listRemarketingCoupons,
  listRules,
  ruleCreateSchema,
  ruleUpdateSchema,
  updateRule,
} from "@backend/lib/saas-recovery/repository";
import { recoveryReport } from "@backend/lib/saas-recovery/report";

async function trail(userId: string, message: string, ruleId?: string) {
  await logCommercialEvent({
    tenantId: AGENCY_CRM_TENANT_ID,
    space: AGENCY_CRM_SPACE,
    type: "saas.recovery_changed",
    message,
    userId,
    metadata: ruleId ? { ruleId } : undefined,
  });
}

@Controller("api/painel/saas/experiencia")
export class SaasExperienciaController {
  @Get("resumo")
  async resumo() {
    await requireMasterAdmin();
    return experienceOverview(prisma);
  }

  @Get("recuperacao")
  async recuperacao() {
    await requireMasterAdmin();
    const [rules, report, coupons] = await Promise.all([
      listRules(prisma),
      recoveryReport(prisma),
      listRemarketingCoupons(prisma),
    ]);
    return { rules, report, coupons, reasons: REASON_LABEL };
  }

  @Post("recuperacao/regras")
  async criarRegra(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = ruleCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(parsed.error.issues[0]?.message ?? "inválido");
    }
    const row = await createRule(prisma, parsed.data, actor.id);
    await trail(actor.id, "Regra de recuperação criada.", row.id);
    return row;
  }

  @Patch("recuperacao/regras/:id")
  @HttpCode(200)
  async atualizarRegra(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    if (id.length < 5 || id.length > 40) {
      throw new NotFoundError("regra inexistente");
    }
    const parsed = ruleUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(parsed.error.issues[0]?.message ?? "inválido");
    }
    await updateRule(prisma, id, parsed.data);
    await trail(actor.id, "Regra de recuperação atualizada.", id);
    return { ok: true };
  }

  @Delete("recuperacao/regras/:id")
  @HttpCode(200)
  async excluirRegra(@Param("id") id: string) {
    const actor = await requireMasterAdmin();
    if (id.length < 5 || id.length > 40) {
      throw new NotFoundError("regra inexistente");
    }
    await deleteRule(prisma, id);
    await trail(actor.id, "Regra de recuperação excluída.", id);
    return { ok: true };
  }
}
