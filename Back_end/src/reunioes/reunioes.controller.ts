/**
 * NestJS do domínio reunioes (PR 7.6).
 *
 * Controllers finos sobre `lib/reunioes`. Fase 11: reservas Next removidas — Nest é a única borda HTTP deste prefixo.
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
import { NotFoundError } from "@backend/lib/api";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  cancelMeeting,
  createTemplate,
  endMeeting,
  getMeeting,
  listMeetings,
  listTemplates,
  softDeleteMeeting,
  softDeleteTemplate,
  startMeeting,
  updateMeeting,
  updateTemplate,
} from "@backend/lib/reunioes/repository";
import {
  endMeetingSchema,
  startMeetingSchema,
  templateSchema,
  updateMeetingSchema,
} from "@backend/lib/reunioes/validation";

@Controller("api/painel/reunioes")
export class ReunioesController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  @Get()
  async listar() {
    await this.usuarioAutenticado();
    return { meetings: await listMeetings() };
  }

  @Post()
  async iniciar(@Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = startMeetingSchema.parse(body ?? {});
    return startMeeting(parsed, user.id, {
      name: user.name,
      email: user.email,
    });
  }

  @Get("templates")
  async listarTemplates() {
    await this.usuarioAutenticado();
    return { templates: await listTemplates() };
  }

  @Post("templates")
  async criarTemplate(@Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = templateSchema.parse(body ?? {});
    const template = await createTemplate(parsed, user.id);
    return { template };
  }

  @Patch("templates/:id")
  async atualizarTemplate(@Param("id") id: string, @Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = templateSchema.parse(body ?? {});
    const template = await updateTemplate(id, parsed);
    return { template };
  }

  @Delete("templates/:id")
  async apagarTemplate(@Param("id") id: string) {
    await this.usuarioAutenticado();
    await softDeleteTemplate(id);
    return { ok: true };
  }

  @Post(":id/encerrar")
  @HttpCode(200)
  async encerrar(@Param("id") id: string, @Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = endMeetingSchema.parse(body ?? {});
    return endMeeting(id, parsed, user.id);
  }

  @Post(":id/cancelar")
  @HttpCode(200)
  async cancelar(@Param("id") id: string) {
    const user = await this.usuarioAutenticado();
    return cancelMeeting(id, user.id);
  }

  @Get(":id")
  async obter(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const meeting = await getMeeting(id);
    if (!meeting) throw new NotFoundError("Reunião não encontrada");
    return { meeting };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = updateMeetingSchema.parse(body ?? {});
    const meeting = await updateMeeting(id, parsed);
    return { meeting };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await this.usuarioAutenticado();
    await softDeleteMeeting(id);
    return { ok: true };
  }
}
