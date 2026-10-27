/**
 * NestJS do domínio WhatsApp — rotas de meta-dados (fase 9).
 *
 * Controller fino sobre `lib/whatsapp/*`. Cobre:
 * - accounts (GET)
 * - departments (GET, POST, PATCH/:id, DELETE/:id)
 * - flows (GET, POST, PATCH/:id, DELETE/:id)
 * - quick-replies (GET, POST, PATCH/:id, DELETE/:id)
 *
 * Prefixo: `api/painel/whatsapp` (mesmo do Next).
 * Registrado ANTES de `WhatsappAccountController` no módulo para que
 * `accounts`, `departments`, `flows`, `quick-replies` não sejam engolidos
 * pelo `:account` do controller irmão.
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
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { prisma } from "@backend/lib/prisma";
import { SPACES, isSpaceId } from "@backend/lib/spaces/config";
import { getDefaultTenantId } from "@backend/lib/tenant/context";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { gwJson } from "@backend/lib/whatsapp/gateway";
import { getAllowedWhatsAppSpaceIds } from "@backend/lib/whatsapp/guard";
import type { SessionState, WaAccount } from "@backend/lib/whatsapp/types";
import {
  createDepartment,
  listDepartments,
  updateDepartment,
  archiveDepartment,
} from "@backend/lib/whatsapp/departments/repository";
import {
  createDepartmentSchema,
  updateDepartmentSchema,
} from "@backend/lib/whatsapp/departments/validation";
import {
  createFlow,
  listFlows,
  updateFlow,
  deleteFlow,
} from "@backend/lib/whatsapp/flows/repository";
import {
  createFlowSchema,
  updateFlowSchema,
} from "@backend/lib/whatsapp/flows/validation";
import {
  createQuickReply,
  listQuickReplies,
  updateQuickReply,
  deleteQuickReply,
} from "@backend/lib/whatsapp/quick-replies/repository";
import {
  createQuickReplySchema,
  updateQuickReplySchema,
} from "@backend/lib/whatsapp/quick-replies/validation";
import { usuarioAutenticado, resolverEspaco } from "./whatsapp.http";
import { ForbiddenError } from "@backend/lib/api";
import { BadRequestError } from "@backend/lib/api-errors";

@Controller("api/painel/whatsapp")
export class WhatsappMetaController {
  // ── accounts ──────────────────────────────────────────────────────────

  @Get("accounts")
  async listarContas() {
    const user = await usuarioAutenticado();
    const allowed = getAllowedWhatsAppSpaceIds(user);
    const tenantId = user.tenantId ?? getDefaultTenantId();

    const channelAccounts = await prisma.channelAccount.findMany({
      where: {
        tenantId,
        space: { in: allowed },
        channel: "WHATSAPP",
        active: true,
      },
      orderBy: { createdAt: "asc" },
    });
    const accountBySpace = new Map(channelAccounts.map((a) => [a.space, a]));

    let states: SessionState[] = [];
    try {
      const data = await gwJson<{ sessions: SessionState[] }>("/sessions");
      states = data.sessions;
    } catch {
      /* gateway offline → status "unknown" */
    }

    const accounts: WaAccount[] = allowed.map((id) => {
      const channelAccount = accountBySpace.get(id);
      if (channelAccount?.provider === "WHATSAPP_CLOUD_API") {
        const configured = Boolean(
          process.env.WHATSAPP_CLOUD_ACCESS_TOKEN?.trim() &&
            process.env.WHATSAPP_CLOUD_API_VERSION?.trim(),
        );
        return {
          id,
          label: channelAccount.displayName || SPACES[id].name,
          status: configured ? "connected" : "unknown",
          phone: channelAccount.phoneNumber ?? undefined,
          displayName: channelAccount.displayName ?? undefined,
        };
      }
      const state = states.find(
        (s) => s.id === (channelAccount?.externalId ?? id),
      );
      return {
        id,
        label: channelAccount?.displayName || SPACES[id].name,
        status: state?.status ?? "unknown",
        phone: state?.phone,
        error: state?.error,
        displayName: state?.displayName,
        notify: state?.notify,
      };
    });

    return { accounts };
  }

  // ── departments ───────────────────────────────────────────────────────

  @Get("departments")
  async listarDepartamentos(
    @Query("space") spaceParam?: string,
    @Query("includeInactive") includeInactiveParam?: string,
  ) {
    const user = await usuarioAutenticado();
    const space = resolverEspaco(spaceParam, user);
    const includeInactive = includeInactiveParam === "1";
    return {
      departments: await listDepartments(space, { includeInactive }),
    };
  }

  @Post("departments")
  @HttpCode(201)
  async criarDepartamento(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const access = await requireTenantAdmin();
    const parsed = createDepartmentSchema.safeParse(body);
    if (!parsed.success) {
      res.status(400);
      return { error: "Dados inválidos.", issues: parsed.error.issues };
    }
    const allowed = getAllowedWhatsAppSpaceIds(access.user);
    if (!isSpaceId(parsed.data.space) || !allowed.includes(parsed.data.space)) {
      throw new ForbiddenError("Sem acesso a este espaço.");
    }
    return {
      department: await createDepartment(parsed.data.space, parsed.data),
    };
  }

  @Patch("departments/:id")
  async atualizarDepartamento(
    @Param("id") id: string,
    @Query("space") spaceParam: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const access = await requireTenantAdmin();
    const allowed = getAllowedWhatsAppSpaceIds(access.user);
    if (!spaceParam) throw new BadRequestError("Informe o espaço (?space=).");
    if (!isSpaceId(spaceParam) || !allowed.includes(spaceParam)) {
      throw new ForbiddenError("Sem acesso a este espaço.");
    }
    const parsed = updateDepartmentSchema.safeParse(body);
    if (!parsed.success) {
      res.status(400);
      return { error: "Dados inválidos.", issues: parsed.error.issues };
    }
    return {
      department: await updateDepartment(spaceParam, id, parsed.data),
    };
  }

  @Delete("departments/:id")
  async excluirDepartamento(
    @Param("id") id: string,
    @Query("space") spaceParam: string | undefined,
  ) {
    const access = await requireTenantAdmin();
    const allowed = getAllowedWhatsAppSpaceIds(access.user);
    if (!spaceParam) throw new BadRequestError("Informe o espaço (?space=).");
    if (!isSpaceId(spaceParam) || !allowed.includes(spaceParam)) {
      throw new ForbiddenError("Sem acesso a este espaço.");
    }
    return { department: await archiveDepartment(spaceParam, id) };
  }

  // ── flows ─────────────────────────────────────────────────────────────

  @Get("flows")
  async listarFluxos(@Query("space") spaceParam?: string) {
    const access = await requireTenantAdmin();
    const space = resolverEspaco(spaceParam, access.user);
    return { flows: await listFlows(space) };
  }

  @Post("flows")
  @HttpCode(201)
  async criarFluxo(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const access = await requireTenantAdmin();
    const parsed = createFlowSchema.safeParse(body);
    if (!parsed.success) {
      res.status(400);
      return { error: "Dados inválidos.", issues: parsed.error.issues };
    }
    const allowed = getAllowedWhatsAppSpaceIds(access.user);
    if (!isSpaceId(parsed.data.space) || !allowed.includes(parsed.data.space)) {
      throw new ForbiddenError("Sem acesso a este espaço.");
    }
    return { flow: await createFlow(parsed.data) };
  }

  @Patch("flows/:id")
  async atualizarFluxo(
    @Param("id") id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    await requireTenantAdmin();
    const parsed = updateFlowSchema.safeParse(body);
    if (!parsed.success) {
      res.status(400);
      return { error: "Dados inválidos.", issues: parsed.error.issues };
    }
    return { flow: await updateFlow(id, parsed.data) };
  }

  @Delete("flows/:id")
  async excluirFluxo(@Param("id") id: string) {
    await requireTenantAdmin();
    await deleteFlow(id);
    return { ok: true };
  }

  // ── quick-replies ─────────────────────────────────────────────────────

  @Get("quick-replies")
  async listarRespostasRapidas(@Query("space") spaceParam?: string) {
    const user = await usuarioAutenticado();
    const space = resolverEspaco(spaceParam, user);
    return { quickReplies: await listQuickReplies(space) };
  }

  @Post("quick-replies")
  @HttpCode(201)
  async criarRespostaRapida(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const access = await requireTenantAdmin();
    const parsed = createQuickReplySchema.safeParse(body);
    if (!parsed.success) {
      res.status(400);
      return { error: "Dados inválidos.", issues: parsed.error.issues };
    }
    const allowed = getAllowedWhatsAppSpaceIds(access.user);
    if (!isSpaceId(parsed.data.space) || !allowed.includes(parsed.data.space)) {
      throw new ForbiddenError("Sem acesso a este espaço.");
    }
    return { quickReply: await createQuickReply(parsed.data) };
  }

  @Patch("quick-replies/:id")
  async atualizarRespostaRapida(
    @Param("id") id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    await requireTenantAdmin();
    const parsed = updateQuickReplySchema.safeParse(body);
    if (!parsed.success) {
      res.status(400);
      return { error: "Dados inválidos.", issues: parsed.error.issues };
    }
    return { quickReply: await updateQuickReply(id, parsed.data) };
  }

  @Delete("quick-replies/:id")
  async excluirRespostaRapida(@Param("id") id: string) {
    await requireTenantAdmin();
    await deleteQuickReply(id);
    return { ok: true };
  }
}
