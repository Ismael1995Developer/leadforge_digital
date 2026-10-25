/**
 * Piloto NestJS do domínio Notificações (PR 5.1).
 *
 * Controllers finos sobre `lib/notificacoes` — mesma regra, mesmo escopo
 * (tenant provado + spaces permitidos + userId da sessão). O AuthGuard global
 * já exigiu autenticação; aqui NÃO se chama `requireAuth` de novo (evita
 * contar a chave de API duas vezes). Preferências exigem login de painel
 * (`via !== "api-key"`), como a rota Next com `requireSessionAuth`.
 *
 * Rotas Next em `Front_End/src/app/api/painel/notificacoes/**` ficam como
 * reserva; o desvio `API_NEST_PREFIXOS=/api/painel/notificacoes` ativa o Nest.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import { ForbiddenError, UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  listNotificationPreferences,
  notificationPreferenceBodySchema,
  setNotificationPreference,
} from "@backend/lib/notificacoes/preferences";
import {
  countUnreadNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "@backend/lib/notificacoes/repository";
import { resolveNotificationTenantId } from "@backend/lib/notificacoes/tenant";
import { getAllowedSpaceIds } from "@backend/lib/spaces/server";

function numberParam(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

@Controller("api/painel/notificacoes")
export class NotificacoesController {
  /** Quem a sessão/chave identificou — o guard global já autenticou. */
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  /** Preferências são da pessoa logada — chave de agente não opera. */
  private async usuarioDaSessao() {
    const user = await this.usuarioAutenticado();
    if (user.via === "api-key") {
      throw new ForbiddenError("Esta operação exige login no painel.");
    }
    return user;
  }

  private async escopoLista() {
    const user = await this.usuarioAutenticado();
    const allowedSpaces = await getAllowedSpaceIds();
    const tenantId = await resolveNotificationTenantId(user);
    return {
      tenantId,
      userId: user.id,
      allowedSpaces,
    };
  }

  @Get("preferencias")
  async listarPreferencias() {
    const user = await this.usuarioDaSessao();
    const tenantId = await resolveNotificationTenantId(user);
    const preferences = await listNotificationPreferences(tenantId, user.id);
    return { preferences };
  }

  @Put("preferencias")
  async gravarPreferencia(@Body() body: unknown) {
    const user = await this.usuarioDaSessao();
    const tenantId = await resolveNotificationTenantId(user);
    const parsed = notificationPreferenceBodySchema.parse(body ?? null);
    await setNotificationPreference(
      tenantId,
      user.id,
      parsed.type,
      parsed.enabled,
    );
    const preferences = await listNotificationPreferences(tenantId, user.id);
    return { preferences };
  }

  @Get("nao-lidas")
  async contarNaoLidas() {
    const escopo = await this.escopoLista();
    const count = await countUnreadNotifications(escopo);
    return { count };
  }

  @Post("ler-todas")
  @HttpCode(200)
  async lerTodas() {
    const escopo = await this.escopoLista();
    return markAllNotificationsRead(escopo);
  }

  @Get()
  async listar(
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string,
  ) {
    const escopo = await this.escopoLista();
    return listNotifications(escopo, {
      page: numberParam(page),
      pageSize: numberParam(pageSize),
    });
  }

  @Post(":id/ler")
  @HttpCode(200)
  async lerUma(@Param("id") id: string) {
    const escopo = await this.escopoLista();
    await markNotificationRead(id, escopo);
    return { ok: true };
  }
}
