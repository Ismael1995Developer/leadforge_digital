import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getBoard, createTask } from "@backend/lib/tarefas/repository";
import { createTaskSchema } from "@backend/lib/tarefas/validation";
import type { Priority } from "@backend/lib/tarefas/types";
import { listTaskTags } from "@backend/lib/tarefas/tags/repository";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/tarefas — board agrupado por status (+ filtros opcionais). */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const clientId = searchParams.get("clientId")?.trim() || undefined;
    const dealId = searchParams.get("dealId")?.trim() || undefined;
    const priorityParam = searchParams.get("priority");
    const priority = (
      ["LOW", "MEDIUM", "HIGH", "URGENT"] as Priority[]
    ).includes(priorityParam as Priority)
      ? (priorityParam as Priority)
      : undefined;

    // Catálogo de etiquetas junto do board (§13: zero fetch por card/coluna)
    // — o Kanban já carrega tudo numa chamada só; a cor de cada etiqueta
    // aproveita essa mesma viagem em vez de uma rota own por card.
    const [board, tagCatalog] = await Promise.all([
      getBoard({ q, clientId, dealId, priority }),
      listTaskTags(),
    ]);
    return NextResponse.json({ board, tagCatalog });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/tarefas — cria uma nova tarefa. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();

    const parsed = createTaskSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    // PR12: criação interativa (esta rota — form manual, "add activity" do
    // Deal, quick-add) exige `workContext` explícito nos espaços com a
    // política ligada. Chamadores internos (ActivityTemplate, Kickoff,
    // Meeting, recorrência) usam `createTask()` diretamente e nunca passam
    // por aqui — não são afetados por esta checagem.
    const space = await getActiveSpace();
    if (space.requireClientForOperationalTasks && !parsed.data.workContext) {
      return NextResponse.json(
        {
          error:
            "Selecione o contexto da tarefa (Interna, Comercial ou Cliente).",
        },
        { status: 400 },
      );
    }

    const task = await createTask(parsed.data, user.id);
    return NextResponse.json({ task }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
