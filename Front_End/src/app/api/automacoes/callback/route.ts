import { NextRequest, NextResponse } from "next/server";
import {
  isCallbackAutomation,
  recordRun,
} from "@backend/lib/automacoes/repository";
import { secretMatches } from "@backend/lib/security/timing-safe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/automacoes/callback — chamado PELO N8N (sem sessão) para registrar
 * o resultado de uma automação. Autenticado por um segredo compartilhado no
 * header `x-automation-secret` (env AUTOMATION_CALLBACK_SECRET).
 * Body: { automationId, status, error?, payload? }
 */
export async function POST(req: NextRequest) {
  const secret = process.env.AUTOMATION_CALLBACK_SECRET;
  if (!secret) {
    return NextResponse.json(
      {
        error: "Callback não configurado (defina AUTOMATION_CALLBACK_SECRET).",
      },
      { status: 503 },
    );
  }
  if (!secretMatches(req.headers.get("x-automation-secret"), secret)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const automationId = String(body?.automationId ?? "").trim();
    if (!automationId) {
      return NextResponse.json(
        { error: "automationId é obrigatório." },
        { status: 400 },
      );
    }
    // 017.5: só automação da agência. Inexistente e de SaaS dão a mesma resposta.
    if (!(await isCallbackAutomation(automationId))) {
      return NextResponse.json(
        { error: "Falha ao registrar (automação inexistente?)." },
        { status: 400 },
      );
    }
    const status = String(body?.status ?? "success");
    const error = body?.error ? String(body.error) : undefined;

    await recordRun(automationId, status, "n8n", body?.payload, error);
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Falha ao registrar (automação inexistente?)." },
      { status: 400 },
    );
  }
}
