/**
 * Passos e métricas do onboarding SaaS (Feature-052.3). Master com 2FA. O
 * cliente só lê o próprio checklist por `api/flow/onboarding`, nunca por aqui.
 * Toda mudança vai para a trilha (`saas.onboarding_step_changed`).
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { prisma } from "@backend/lib/prisma";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import {
  createStep,
  deleteStep,
  listAdminSteps,
  loadMetrics,
  reorderSteps,
  stepCreateSchema,
  stepOrderSchema,
  stepUpdateSchema,
  updateStep,
} from "@backend/lib/saas-onboarding/admin";
import { FACT_CATALOG } from "@backend/lib/saas-onboarding/facts";

async function trail(userId: string, message: string, stepId?: string) {
  await logCommercialEvent({
    tenantId: AGENCY_CRM_TENANT_ID,
    space: AGENCY_CRM_SPACE,
    type: "saas.onboarding_step_changed",
    message,
    userId,
    metadata: stepId ? { stepId } : undefined,
  });
}

function checkId(id: string) {
  if (id.length < 5 || id.length > 40) {
    throw new NotFoundError("passo inexistente");
  }
}

@Controller("api/painel/saas/onboarding")
export class SaasOnboardingController {
  @Get()
  async listar(@Query("produto") produto?: string) {
    await requireMasterAdmin();
    const productKey = produto ?? "leadforge_flow";
    if (!(productKey in FACT_CATALOG)) {
      throw new BadRequestError("produto inválido");
    }
    return {
      steps: await listAdminSteps(prisma),
      metrics: await loadMetrics(prisma, productKey),
      facts: FACT_CATALOG,
    };
  }

  @Post()
  async criar(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = stepCreateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const step = await createStep(prisma, parsed.data);
    await trail(
      actor.id,
      `Passo de onboarding criado (${step.factKey}).`,
      step.id,
    );
    return step;
  }

  @Put("ordem")
  async ordenar(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = stepOrderSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    await reorderSteps(prisma, parsed.data.productKey, parsed.data.ids);
    await trail(actor.id, "Ordem dos passos de onboarding alterada.");
    return { ok: true };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    checkId(id);
    const parsed = stepUpdateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const step = await updateStep(prisma, id, parsed.data);
    await trail(
      actor.id,
      `Passo de onboarding atualizado (${step.factKey}).`,
      id,
    );
    return step;
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    const actor = await requireMasterAdmin();
    checkId(id);
    await deleteStep(prisma, id);
    await trail(actor.id, "Passo de onboarding removido.", id);
    return { ok: true };
  }
}
