/**
 * GET /api/chamados/projetos?space=myfamily — opções do select "Projeto
 * relacionado (opcional)" do portal PÚBLICO de chamados.
 *
 * Público de propósito (o formulário não tem login) e, por isso, devolve o
 * mínimo: referência opaca, nome, fase e fim da garantia. Nada de id interno,
 * tenant, horas, tarefas, chamados, responsáveis ou valores.
 *
 * Só aparecem projetos que o admin liberou (`ticketPortalVisible`) E que
 * estão em Beta ou garantia válida — a mesma regra de correção da triagem.
 * Escolher um deles no formulário gera apenas PEDIDO de vínculo.
 *
 * Rate limit por IP, em memória, mesmo padrão de POST /api/chamados.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { getTicketForm } from "@/lib/tickets/form-config";
import { listTicketPortalProjectsForSpace } from "@/lib/tickets/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({ space: z.string().trim().min(2).max(40) });

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export async function GET(req: NextRequest) {
  try {
    const limit = rateLimit(`chamado-projetos:${clientIp(req)}`, 30, 60_000);
    if (!limit.ok) {
      return NextResponse.json(
        { error: "Muitas consultas seguidas. Aguarde um momento." },
        { status: 429 },
      );
    }

    const parsed = querySchema.safeParse(
      Object.fromEntries(new URL(req.url).searchParams),
    );
    const cfg = parsed.success ? getTicketForm(parsed.data.space) : null;
    if (!parsed.success || !cfg?.enabled || !cfg.showProjectSelection) {
      return NextResponse.json(
        { error: "Seleção de projeto indisponível para este espaço." },
        { status: 404 },
      );
    }

    const projects = await listTicketPortalProjectsForSpace(parsed.data.space);
    return NextResponse.json(
      { projects },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return handleApiError(error);
  }
}
