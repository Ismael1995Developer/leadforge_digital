import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import {
  isAiAutoReplyGloballyEnabled,
  isAiGloballyEnabled,
} from "@backend/lib/ai/policy";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  enabled: z.boolean(),
  autoReplyEnabled: z.boolean().default(false),
  monthlyLimitCents: z.number().int().positive().nullable().optional(),
});

async function readSettings() {
  const tenantId = await getCurrentTenantId();
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: {
      aiEnabled: true,
      aiAutoReplyEnabled: true,
      aiMonthlyLimitCents: true,
    },
  });
  return {
    globalEnabled: isAiGloballyEnabled(),
    globalAutoReplyEnabled: isAiAutoReplyGloballyEnabled(),
    enabled: tenant?.aiEnabled ?? false,
    autoReplyEnabled: tenant?.aiAutoReplyEnabled ?? false,
    monthlyLimitCents: tenant?.aiMonthlyLimitCents ?? null,
  };
}

export async function GET() {
  try {
    await requireTenantAdmin();
    return NextResponse.json({ settings: await readSettings() });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Configuração de IA inválida.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const tenantId = await getCurrentTenantId();
    await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        aiEnabled: parsed.data.enabled,
        aiAutoReplyEnabled: parsed.data.enabled && parsed.data.autoReplyEnabled,
        aiMonthlyLimitCents: parsed.data.monthlyLimitCents ?? null,
      },
    });
    return NextResponse.json({ settings: await readSettings() });
  } catch (error) {
    return handleApiError(error);
  }
}
