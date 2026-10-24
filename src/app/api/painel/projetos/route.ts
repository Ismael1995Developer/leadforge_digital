import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  getBoard,
  listProjects,
  listArchived,
  createProject,
} from "@backend/lib/projetos/repository";
import { createProjectSchema } from "@backend/lib/projetos/validation";
import {
  PROJECT_FLOW_IDS,
  type ProjectFlowId,
} from "@backend/lib/projetos/config";
import type { Priority } from "@backend/lib/projetos/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRIORITIES: Priority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];

/**
 * GET /api/painel/projetos
 *  - ?flow=gd            → board (Kanban) agrupado por etapa do fluxo
 *  - ?view=table (+ filtros) → lista plana (visão Tabela/Cadastro)
 *  - ?view=archive       → todo projeto agrupado por cliente (aba Arquivos)
 */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const view = searchParams.get("view");
    const flowParam = searchParams.get("flow");
    const flow = PROJECT_FLOW_IDS.includes(flowParam as ProjectFlowId)
      ? (flowParam as ProjectFlowId)
      : undefined;

    if (view === "archive") {
      const groups = await listArchived();
      return NextResponse.json({ groups });
    }

    if (view === "table") {
      const q = searchParams.get("q")?.trim() || undefined;
      const serviceType = searchParams.get("serviceType")?.trim() || undefined;
      const concessionaria =
        searchParams.get("concessionaria")?.trim() || undefined;
      const priorityParam = searchParams.get("priority");
      const priority = PRIORITIES.includes(priorityParam as Priority)
        ? (priorityParam as Priority)
        : undefined;
      const projects = await listProjects({
        q,
        flow,
        serviceType,
        concessionaria,
        priority,
      });
      return NextResponse.json({ projects });
    }

    const board = await getBoard(flow ?? "gd");
    return NextResponse.json({ board });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/projetos — cria um novo projeto. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();

    const parsed = createProjectSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const project = await createProject(parsed.data, user.id);
    return NextResponse.json({ project }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
