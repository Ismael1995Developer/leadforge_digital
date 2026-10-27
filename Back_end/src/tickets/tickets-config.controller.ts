/**
 * NestJS — rotas ESTÁTICAS do domínio Tickets (Fase 9).
 *
 * Separado do controller base para que `fila`, `aprovadores`, `avisos`,
 * `encerramento-automatico` e `sla` resolvam antes de `:id`.
 * Registrado PRIMEIRO no array `controllers` de `TicketsModule`.
 *
 * Thin controller sobre `@backend/lib/tickets/*`. Guards de domínio
 * (`requireTicketsUser`, `requireTicketsOwner`) chamados nos handlers
 * exatamente como no Next.
 */

import { Body, Controller, Get, HttpCode, Put } from "@nestjs/common";
import { z } from "zod";
import { BadRequestError } from "@backend/lib/api";
import { requireTicketsUser } from "@backend/lib/tickets/scope";
import { requireTicketsOwner } from "@backend/lib/tickets/scope";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getTicketForm } from "@backend/lib/tickets/form-config";
import { listTicketQueue } from "@backend/lib/tickets/queue-repository";
import {
  getApproverConfig,
  saveApproverConfig,
} from "@backend/lib/tickets/approver-config";
import { resolveApprovalMode } from "@backend/lib/tickets/approval-mode";
import {
  getTicketNotificationConfig,
  saveTicketNotificationConfig,
} from "@backend/lib/tickets/notification-config";
import {
  getClosureAutoConfig,
  saveClosureAutoConfig,
} from "@backend/lib/tickets/closure-auto-config";
import {
  getTicketQueueSettings,
  updateTicketQueueSettings,
} from "@backend/lib/tickets/queue-settings";
import { updateTicketQueueSettingsSchema } from "@backend/lib/tickets/validation";

// ── Schemas locais (mesmos do Next) ─────────────────────────────────────

const aprovadoresBodySchema = z.object({
  requireExternalApproval: z.boolean(),
  primaryEmail: z.string().trim().optional(),
  primaryName: z.string().trim().optional().nullable(),
  secondaryEmail: z.string().trim().optional().nullable(),
  secondaryName: z.string().trim().optional().nullable(),
  responseDeadlineHours: z.number().int().optional(),
  countBusinessHoursOnly: z.boolean().optional(),
  businessDays: z.array(z.number().int()).optional(),
  businessStart: z.string().optional(),
  businessEnd: z.string().optional(),
  timezone: z.string().optional(),
});

const avisosBodySchema = z.object({
  newTicketEmail: z.string().max(300).nullable().optional(),
});

const encerramentoAutoBodySchema = z
  .object({
    enabled: z.boolean().optional(),
    windowHours: z.number().int().optional(),
    businessHoursOnly: z.boolean().optional(),
    reminderEnabled: z.boolean().optional(),
  })
  .strict();

// ── Helpers ─────────────────────────────────────────────────────────────

async function spaceComChamados(): Promise<string> {
  const space = await getActiveSpaceId();
  if (!getTicketForm(space)) {
    throw new BadRequestError("Este espaço não usa o módulo de Chamados.");
  }
  return space;
}

@Controller("api/painel/tickets")
export class TicketsConfigController {
  // ── GET /api/painel/tickets/fila ────────────────────────────────────

  @Get("fila")
  async fila() {
    await requireTicketsUser();
    const queue = await listTicketQueue();
    return queue;
  }

  // ── GET/PUT /api/painel/tickets/aprovadores ─────────────────────────

  @Get("aprovadores")
  async lerAprovadores() {
    const { tenantId } = await requireTicketsOwner();
    const space = await spaceComChamados();
    const config = await getApproverConfig(tenantId, space);
    return {
      mode: resolveApprovalMode(config),
      config,
    };
  }

  @Put("aprovadores")
  @HttpCode(200)
  async salvarAprovadores(@Body() body: unknown) {
    const me = await requireTicketsOwner();
    const { tenantId } = me;
    const space = await spaceComChamados();

    const parsed = aprovadoresBodySchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
    }
    const input = parsed.data;

    const atual = await getApproverConfig(tenantId, space);
    const principal = input.primaryEmail?.trim() || atual?.primaryEmail || null;

    if (input.requireExternalApproval && !principal?.includes("@")) {
      throw new BadRequestError(
        "Cadastre o e-mail do aprovador principal antes de exigir aprovação externa — sem ele, todo chamado faturável ficaria parado sem ninguém ser avisado.",
      );
    }

    const config = await saveApproverConfig(
      tenantId,
      space,
      { ...input, primaryEmail: principal },
      me.user.id,
    );

    return {
      mode: resolveApprovalMode({
        requireExternalApproval: input.requireExternalApproval,
      }),
      config,
    };
  }

  // ── GET/PUT /api/painel/tickets/avisos ──────────────────────────────

  @Get("avisos")
  async lerAvisos() {
    const { tenantId } = await requireTicketsOwner();
    const space = await spaceComChamados();
    const config = await getTicketNotificationConfig(tenantId, space);
    return { newTicketEmail: config?.newTicketEmail ?? null };
  }

  @Put("avisos")
  @HttpCode(200)
  async salvarAvisos(@Body() body: unknown) {
    const me = await requireTicketsOwner();
    const space = await spaceComChamados();

    const parsed = avisosBodySchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
    }

    const config = await saveTicketNotificationConfig(
      me.tenantId,
      space,
      { newTicketEmail: parsed.data.newTicketEmail },
      me.user.id,
    );
    return { newTicketEmail: config.newTicketEmail };
  }

  // ── GET/PUT /api/painel/tickets/encerramento-automatico ─────────────

  @Get("encerramento-automatico")
  async lerEncerramentoAutomatico() {
    const { tenantId } = await requireTicketsOwner();
    const space = await spaceComChamados();
    return getClosureAutoConfig(tenantId, space);
  }

  @Put("encerramento-automatico")
  @HttpCode(200)
  async salvarEncerramentoAutomatico(@Body() body: unknown) {
    const me = await requireTicketsOwner();
    const space = await spaceComChamados();

    const parsed = encerramentoAutoBodySchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
    }

    return saveClosureAutoConfig(me.tenantId, space, parsed.data, me.user.id);
  }

  // ── GET/PUT /api/painel/tickets/sla ─────────────────────────────────

  @Get("sla")
  async lerSla() {
    await requireTicketsOwner();
    const settings = await getTicketQueueSettings();
    return { settings };
  }

  @Put("sla")
  @HttpCode(200)
  async salvarSla(@Body() body: unknown) {
    await requireTicketsOwner();
    const parsed = updateTicketQueueSettingsSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
    }
    const settings = await updateTicketQueueSettings(parsed.data);
    return { settings };
  }
}
