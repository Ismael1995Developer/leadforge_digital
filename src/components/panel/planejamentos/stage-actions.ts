/**
 * Chamadas de transição de etapa usadas pelo detalhe e pelo Kanban (C2.2).
 *
 * Um único lugar fala com as rotas: a tela nunca decide se pode avançar —
 * ela pede, e mostra o que o servidor respondeu (inclusive as tarefas
 * obrigatórias que faltam, quando o gate recusa).
 */

import type { ProjectPlanStageCode } from "@prisma/client";
import type { RemainingRequiredTasks } from "@/lib/planejamentos/stage-flow";

export type StageActionResult =
  | { ok: true }
  | { ok: false; error: string; remaining?: RemainingRequiredTasks };

async function send(
  url: string,
  body: unknown,
  fallback: string,
): Promise<StageActionResult> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return { ok: true };
    const j = await res.json().catch(() => null);
    return {
      ok: false,
      error: j?.error || fallback,
      ...(j?.code === "REQUIRED_TASKS_PENDING" && j.remainingRequiredTasks
        ? { remaining: j.remainingRequiredTasks as RemainingRequiredTasks }
        : {}),
    };
  } catch {
    return { ok: false, error: "Falha de conexão." };
  }
}

export function requestStageAdvance(
  projectId: string,
  stageCode: ProjectPlanStageCode,
): Promise<StageActionResult> {
  return send(
    `/api/painel/planejamentos/${projectId}/avancar-etapa`,
    { stageCode },
    "Não foi possível avançar a etapa.",
  );
}

export function requestStageRevert(
  projectId: string,
  stageCode: ProjectPlanStageCode,
  reason: string,
): Promise<StageActionResult> {
  return send(
    `/api/painel/planejamentos/${projectId}/voltar-etapa`,
    { stageCode, reason },
    "Não foi possível voltar a etapa.",
  );
}

export function requestStageInitialize(
  projectId: string,
): Promise<StageActionResult> {
  return send(
    `/api/painel/planejamentos/${projectId}/inicializar-etapas`,
    {},
    "Não foi possível inicializar as etapas.",
  );
}
