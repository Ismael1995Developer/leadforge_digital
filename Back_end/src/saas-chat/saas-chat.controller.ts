/**
 * Atendimento do chat dos clientes SaaS pela equipe (Feature-021.7). Master com
 * 2FA. O cliente conversa por `api/flow/chat`, nunca por aqui.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  chatAfterSchema,
  chatSendSchema,
  listAdminThreads,
  readAdminThread,
  sendStaffMessage,
} from "@backend/lib/saas-chat/repository";

function idOr404(id: string): string {
  if (id.length < 5 || id.length > 40) {
    throw new NotFoundError("conversa inexistente");
  }
  return id;
}

@Controller("api/painel/saas/chat")
export class SaasChatController {
  @Get()
  async listar() {
    await requireMasterAdmin();
    return { items: await listAdminThreads(prisma) };
  }

  @Get(":id")
  async ler(@Param("id") id: string, @Query() query: Record<string, unknown>) {
    await requireMasterAdmin();
    const parsed = chatAfterSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestError("parâmetros inválidos");
    return readAdminThread(prisma, idOr404(id), parsed.data.after);
  }

  @Post(":id")
  @HttpCode(201)
  async responder(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = chatSendSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    return sendStaffMessage(prisma, {
      threadId: idOr404(id),
      actorId: actor.id,
      actorName: actor.name ?? null,
      data: parsed.data,
    });
  }
}
