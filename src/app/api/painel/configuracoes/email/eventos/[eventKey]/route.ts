/**
 * GET/PUT /api/painel/configuracoes/email/eventos/[eventKey]
 *
 * Configuração de CC por evento de e-mail no Space ativo. Tenant e Space
 * vêm do contexto autenticado — nunca do body.
 *
 * `requireTenantAdmin`: alterar roteamento de e-mail da conta é configuração
 * da conta (mesmo nível do teste SMTP e dos avisos de abertura).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  EMAIL_EVENTS,
  isConfigurableEmailEvent,
  isCcDispatchSupported,
} from "@backend/lib/email/events";
import { EMAIL_SENDER_PROFILE_LABELS } from "@backend/lib/email/sender-profile";
import {
  clearSpaceEmailEventConfig,
  getSpaceEmailEventConfig,
  requireEmailEventKey,
  saveSpaceEmailEventConfig,
} from "@backend/lib/email/space-event-config";
import { getSpace } from "@backend/lib/spaces/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const putSchema = z.object({
  ccEmails: z.array(z.string()).max(2).optional(),
  /** true = apaga a linha e volta ao fallback (sem CC). */
  restoreDefault: z.boolean().optional(),
});

type Params = { params: Promise<{ eventKey: string }> };

function dtoResponse(
  config: Awaited<ReturnType<typeof getSpaceEmailEventConfig>>,
  spaceId: string,
) {
  const meta = EMAIL_EVENTS[config.eventKey];
  const spaceCfg = getSpace(spaceId);
  return {
    eventKey: config.eventKey,
    space: config.space,
    status: meta.status,
    module: meta.module,
    label: meta.label,
    toRole: meta.toRole,
    ccEmails: config.ccEmails,
    configured: config.configured,
    ccDispatchSupported: isCcDispatchSupported(config.eventKey),
    ccClass: meta.ccClass,
    ccBlockedNote: meta.ccBlockedNote ?? null,
    /** Label seguro — nunca o endereço SMTP/env. */
    senderProfile: meta.defaultSenderProfile,
    senderProfileLabel: EMAIL_SENDER_PROFILE_LABELS[meta.defaultSenderProfile],
    clientScope: spaceCfg.clientScope,
    replyToDescription: meta.replyToDescription ?? null,
  };
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { tenantId } = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const eventKey = requireEmailEventKey((await params).eventKey);
    const config = await getSpaceEmailEventConfig(tenantId, space, eventKey);
    return NextResponse.json(dtoResponse(config, space));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const me = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const eventKey = requireEmailEventKey((await params).eventKey);

    const parsed = putSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    }

    if (parsed.data.restoreDefault) {
      if (!isConfigurableEmailEvent(eventKey)) {
        return NextResponse.json(
          { error: "Este evento de e-mail ainda não aceita configuração." },
          { status: 400 },
        );
      }
      const config = await clearSpaceEmailEventConfig(
        me.tenantId,
        space,
        eventKey,
      );
      return NextResponse.json(dtoResponse(config, space));
    }

    if (!isConfigurableEmailEvent(eventKey)) {
      return NextResponse.json(
        { error: "Este evento de e-mail ainda não aceita configuração." },
        { status: 400 },
      );
    }

    if (!isCcDispatchSupported(eventKey)) {
      return NextResponse.json(
        {
          error:
            EMAIL_EVENTS[eventKey].ccBlockedNote ??
            "Este evento não aceita cópia (CC): o conteúdo é exclusivo do destinatário principal.",
        },
        { status: 400 },
      );
    }

    const config = await saveSpaceEmailEventConfig(
      me.tenantId,
      space,
      eventKey,
      { ccEmails: parsed.data.ccEmails ?? [] },
      me.user.id,
    );
    return NextResponse.json(dtoResponse(config, space));
  } catch (error) {
    return handleApiError(error);
  }
}
