/**
 * Fidelidade SaaS (Feature-056.3): programas, ativar/pausar/encerrar e
 * resultados. Só Master com 2FA. Toda mudança entra na trilha
 * (`saas.loyalty_changed`). O cliente lê o próprio histórico em outra rota.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import { z } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { prisma } from "@backend/lib/prisma";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import {
  PROGRAM_STATUSES,
  createProgram,
  listPrograms,
  programCreateSchema,
  setProgramStatus,
} from "@backend/lib/saas-loyalty/repository";
import { loyaltyResults } from "@backend/lib/saas-loyalty/views";

const statusBody = z.object({ status: z.enum(PROGRAM_STATUSES) }).strict();

async function trail(userId: string, message: string, programId?: string) {
  await logCommercialEvent({
    tenantId: AGENCY_CRM_TENANT_ID,
    space: AGENCY_CRM_SPACE,
    type: "saas.loyalty_changed",
    message,
    userId,
    metadata: programId ? { programId } : undefined,
  });
}

@Controller("api/painel/saas/fidelidade")
export class SaasFidelidadeController {
  @Get()
  async listar() {
    await requireMasterAdmin();
    const [programs, results] = await Promise.all([
      listPrograms(prisma),
      loyaltyResults(prisma),
    ]);
    return { programs, results: results.programs };
  }

  @Post()
  async criar(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = programCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(parsed.error.issues[0]?.message ?? "inválido");
    }
    const row = await createProgram(prisma, parsed.data, actor.id);
    await trail(actor.id, "Programa de fidelidade criado.", row.id);
    return row;
  }

  @Patch(":id/status")
  @HttpCode(200)
  async status(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    if (id.length < 5 || id.length > 40) {
      throw new NotFoundError("programa inexistente");
    }
    const parsed = statusBody.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const result = await setProgramStatus(prisma, id, parsed.data.status);
    if (result.changed) {
      await trail(
        actor.id,
        `Programa de fidelidade: ${parsed.data.status}.`,
        id,
      );
    }
    return { ok: true, ...result };
  }
}
