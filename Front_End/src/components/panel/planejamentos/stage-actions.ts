/**
 * Chamadas de transição de etapa usadas pelo detalhe e pelo Kanban (C2.2).
 *
 * Um único lugar fala com as rotas: a tela nunca decide se pode avançar —
 * ela pede, e mostra o que o servidor respondeu (inclusive as tarefas
 * obrigatórias que faltam, quando o gate recusa).
 */

import type { ProjectPlanStageCode } from "@prisma/client";
import type { RemainingRequiredTasks } from "@backend/lib/planejamentos/stage-flow";

export type StageActionResult =
  | { ok: true }
  | { ok: false; error: string; remaining?: RemainingRequiredTasks };

async function send(
  url: string,
  body: unknown,
  fallback: string,
  method: "POST" | "DELETE" = "POST",
): Promise<StageActionResult> {
  try {
    const res = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: method === "DELETE" ? undefined : JSON.stringify(body),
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

export function requestProjectCancel(
  projectId: string,
  reason: string,
): Promise<StageActionResult> {
  return send(
    `/api/painel/planejamentos/${projectId}/cancelar`,
    { reason },
    "Não foi possível cancelar o projeto.",
  );
}

export function requestProjectReactivate(
  projectId: string,
): Promise<StageActionResult> {
  return send(
    `/api/painel/planejamentos/${projectId}/reativar`,
    {},
    "Não foi possível reativar o projeto.",
  );
}

export function requestProjectDelete(
  projectId: string,
): Promise<StageActionResult> {
  return send(
    `/api/painel/planejamentos/${projectId}`,
    null,
    "Não foi possível excluir o projeto.",
    "DELETE",
  );
}
