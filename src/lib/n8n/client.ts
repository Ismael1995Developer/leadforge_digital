/**
 * Cliente do N8N (motor de automação). Lê N8N_BASE_URL + N8N_API_KEY do ambiente
 * (segredos ficam no .env da VPS, fora do git). Tudo server-side.
 * Degrada com elegância: se não configurado/indisponível, retorna vazio em vez
 * de quebrar o painel.
 */

const BASE = (process.env.N8N_BASE_URL ?? "").replace(/\/+$/, "");
const KEY = process.env.N8N_API_KEY ?? "";

export function n8nConfigured(): boolean {
  return Boolean(BASE && KEY);
}

export function n8nBaseUrl(): string {
  return BASE;
}

/** Deep-link para abrir um workflow no N8N. */
export function n8nWorkflowUrl(workflowId: string): string | null {
  return BASE ? `${BASE}/workflow/${workflowId}` : null;
}

export interface N8nWorkflow {
  id: string;
  name: string;
  active: boolean;
}

export interface N8nExecution {
  id: string;
  workflowId: string;
  status: "success" | "error" | "running";
  startedAt: string | null;
}

async function api<T>(path: string): Promise<T | null> {
  if (!n8nConfigured()) return null;
  try {
    const res = await fetch(`${BASE}/api/v1${path}`, {
      headers: { "X-N8N-API-KEY": KEY, accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** Conexão com o N8N: configurado? respondendo? */
export async function n8nHealth(): Promise<{
  configured: boolean;
  connected: boolean;
}> {
  if (!n8nConfigured()) return { configured: false, connected: false };
  const j = await api<{ data: unknown[] }>("/workflows?limit=1");
  return { configured: true, connected: j !== null };
}

export async function listWorkflows(): Promise<N8nWorkflow[]> {
  const j = await api<{
    data: { id: string | number; name: string; active: boolean }[];
  }>("/workflows?limit=200");
  if (!j?.data) return [];
  return j.data.map((w) => ({
    id: String(w.id),
    name: w.name,
    active: Boolean(w.active),
  }));
}

interface RawExecution {
  id: string | number;
  workflowId: string | number;
  status?: string;
  finished?: boolean;
  startedAt?: string;
}

function normalizeStatus(e: RawExecution): N8nExecution["status"] {
  if (e.status) {
    if (e.status === "success") return "success";
    if (["error", "failed", "crashed"].includes(e.status)) return "error";
    return "running";
  }
  return e.finished ? "success" : "running";
}

/** Execuções recentes (todas as workflows) — uma chamada, mapeada por workflow. */
export async function recentExecutions(limit = 100): Promise<N8nExecution[]> {
  const j = await api<{ data: RawExecution[] }>(`/executions?limit=${limit}`);
  if (!j?.data) return [];
  return j.data.map((e) => ({
    id: String(e.id),
    workflowId: String(e.workflowId),
    status: normalizeStatus(e),
    startedAt: e.startedAt ?? null,
  }));
}

/** Última execução por workflowId (para status na lista de automações). */
export async function latestExecutionByWorkflow(): Promise<
  Record<string, N8nExecution>
> {
  const execs = await recentExecutions(100);
  const map: Record<string, N8nExecution> = {};
  for (const e of execs) {
    // recentExecutions vem em ordem decrescente; mantém a primeira vista.
    if (!map[e.workflowId]) map[e.workflowId] = e;
  }
  return map;
}

/** Dispara um webhook do N8N (trigger). */
export async function triggerWebhook(
  url: string,
  payload: unknown,
): Promise<{ ok: boolean; status: number; error?: string }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload ?? {}),
    });
    return { ok: res.ok, status: res.status };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      error: e instanceof Error ? e.message : "Falha ao chamar webhook",
    };
  }
}
