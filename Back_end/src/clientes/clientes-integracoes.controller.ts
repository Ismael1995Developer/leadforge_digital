/**
 * NestJS do domínio clientes — integrações (fase 8).
 *
 * Contas Meta/Google/Umami (`integracoes`), vínculo com projeto Bolten e
 * mapeamento Postiz. Controller fino sobre `lib/integracoes`,
 * `lib/analytics` e `lib/social-publications`. As rotas de escrita de
 * Bolten/Postiz exigem admin de painel (paridade com `requireAdmin` do Next).
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { BadRequestError, ForbiddenError } from "@backend/lib/api";
import { testAnalyticsConnection } from "@backend/lib/analytics/repository";
import {
  getBoltenStatus,
  linkBoltenProject,
  listBoltenProjectsForClient,
  unlinkBoltenProject,
  type BoltenClientScope,
} from "@backend/lib/integracoes/bolten-link";
import {
  deleteIntegration,
  listIntegrations,
  upsertIntegration,
} from "@backend/lib/integracoes/repository";
import {
  boltenLinkSchema,
  integrationConnectionTestSchema,
  integrationUpsertSchema,
} from "@backend/lib/integracoes/validation";
import {
  PostizProvider,
  PostizProviderError,
} from "@backend/lib/social-publications/postiz-provider";
import {
  configurePostizClientMapping,
  listPostizChannelsForClient,
  selectPostizChannelForClient,
  type PostizClientChannelsDTO,
} from "@backend/lib/social-publications/postiz-repository";
import {
  postizChannelSelectionSchema,
  postizClientMappingSchema,
} from "@backend/lib/social-publications/postiz-validation";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  type Query_,
  adminDaSessao,
  respostaInvalida,
  texto,
  usuarioAutenticado,
} from "./clientes.http";

/** Tenant e espaço sempre da sessão; do request só vem o id do cliente. */
async function escopoDoCliente(clientId: string): Promise<BoltenClientScope> {
  const [tenantId, space] = await Promise.all([
    getCurrentTenantId(),
    getActiveSpaceId(),
  ]);
  return { tenantId, space, clientId };
}

/** Erro do provedor Postiz → 400 (pedido ruim) ou 503 (provedor indisponível). */
function respostaPostiz(res: Response, error: PostizProviderError) {
  res.status(error.code === "BAD_REQUEST" ? 400 : 503);
  return { error: error.message, status: error.code };
}

@Controller("api/painel/clientes")
export class ClientesIntegracoesController {
  // ── Integrações (Meta/Google/Umami) ────────────────────────────────

  @Get(":id/integracoes")
  async listar(@Param("id") id: string) {
    await usuarioAutenticado();
    const integrations = await listIntegrations(id);
    return { integrations };
  }

  @Put(":id/integracoes")
  async gravar(
    @Param("id") id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    await usuarioAutenticado();
    const parsed = integrationUpsertSchema.safeParse(body);
    if (!parsed.success) {
      // O card mostra `error`: a 1ª mensagem diz o que corrigir (ex.: website
      // id do Umami no formato errado) em vez de "Dados inválidos.".
      return respostaInvalida(
        res,
        parsed.error.issues[0]?.message ?? "Dados inválidos.",
        parsed.error.issues,
      );
    }
    const integration = await upsertIntegration(id, parsed.data);
    return { integration };
  }

  /** Testa a conexão de analytics do cliente e devolve o estado atualizado. */
  @Post(":id/integracoes")
  @HttpCode(200)
  async testarConexao(@Param("id") id: string, @Body() body: unknown) {
    await usuarioAutenticado();
    if (!integrationConnectionTestSchema.safeParse(body).success) {
      throw new BadRequestError("Dados inválidos.");
    }
    const result = await testAnalyticsConnection(id);
    const integrations = await listIntegrations(id);
    return { result, integrations };
  }

  @Delete(":id/integracoes")
  async remover(@Param("id") id: string, @Query() query: Query_) {
    await usuarioAutenticado();
    const platform = texto(query.platform);
    if (!platform)
      throw new BadRequestError("Informe a plataforma (?platform=).");
    await deleteIntegration(id, platform);
    return { ok: true };
  }

  // ── Bolten (estáticas `link`/`projects` antes de qualquer curinga) ─

  /** Estado do vínculo — só banco. `canManage` diz se a tela mostra ações. */
  @Get(":id/bolten")
  async boltenStatus(@Param("id") id: string) {
    const user = await usuarioAutenticado();
    const status = await getBoltenStatus(await escopoDoCliente(id));
    return {
      bolten: {
        ...status,
        canManage: user.via !== "api-key" && user.role === "admin",
      },
    };
  }

  /** Projetos da conta Bolten disponíveis para vínculo (leitura). Admin. */
  @Get(":id/bolten/projects")
  async boltenProjetos(@Param("id") id: string) {
    await adminDaSessao();
    return listBoltenProjectsForClient(await escopoDoCliente(id));
  }

  /** Vincula (ou troca) o projeto Bolten do cliente. Admin. */
  @Post(":id/bolten/link")
  @HttpCode(200)
  async boltenVincular(
    @Param("id") id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = await adminDaSessao();
    const parsed = boltenLinkSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return respostaInvalida(
        res,
        "Selecione um projeto Bolten.",
        parsed.error.issues,
      );
    }
    const bolten = await linkBoltenProject(
      await escopoDoCliente(id),
      parsed.data.projectId,
      user.id,
    );
    return { bolten };
  }

  /** Remove o vínculo só na LeadForge (soft delete). Admin. */
  @Delete(":id/bolten/link")
  async boltenDesvincular(@Param("id") id: string) {
    const user = await adminDaSessao();
    await unlinkBoltenProject(await escopoDoCliente(id), user.id);
    return { ok: true };
  }

  // ── Postiz (estática `canais` antes de qualquer curinga) ───────────

  /** Escolhe explicitamente a conta do grupo que publica num canal. Admin. */
  @Put(":id/postiz/canais")
  async postizEscolherCanal(
    @Param("id") id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    await adminDaSessao();
    const parsed = postizChannelSelectionSchema.parse(body);
    try {
      return {
        selection: await selectPostizChannelForClient(
          await escopoDoCliente(id),
          parsed,
        ),
      };
    } catch (error) {
      if (error instanceof PostizProviderError) {
        return respostaPostiz(res, error);
      }
      throw error;
    }
  }

  @Get(":id/postiz")
  async postizLer(@Param("id") id: string) {
    await usuarioAutenticado();
    try {
      return {
        postiz: await listPostizChannelsForClient(await escopoDoCliente(id)),
      };
    } catch (error) {
      // Falta de contratação é um ESTADO da tela, não um erro de acesso: a UI
      // precisa dizer "não contratado" em vez de mostrar 403 genérico. O acesso
      // em si segue negado nas rotas de escrita e no publish.
      if (error instanceof ForbiddenError) {
        return {
          postiz: {
            provider: "LEGACY",
            configured: false,
            enabled: false,
            groupName: null,
            entitlement: "INACTIVE",
            globalConfigured: new PostizProvider().isConfigured(),
            available: false,
            channels: [],
            selections: {},
          } satisfies PostizClientChannelsDTO,
        };
      }
      throw error;
    }
  }

  @Put(":id/postiz")
  async postizConfigurar(
    @Param("id") id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    await adminDaSessao();
    const parsed = postizClientMappingSchema.parse(body);
    try {
      return {
        postiz: await configurePostizClientMapping(
          await escopoDoCliente(id),
          parsed,
        ),
      };
    } catch (error) {
      if (error instanceof PostizProviderError) {
        return respostaPostiz(res, error);
      }
      throw error;
    }
  }
}
