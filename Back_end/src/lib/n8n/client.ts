/**
 * Cliente do n8n usado pela Central de Automações.
 *
 * A conexão pode ser configurada por Configurações (a chave fica cifrada no
 * banco) ou, enquanto não houver configuração salva, pelas variáveis legadas
 * N8N_BASE_URL e N8N_API_KEY. Nada deste módulo deve ser importado pelo
 * navegador.
 */

import { prisma } from "@backend/lib/prisma";
import { decryptSecret, encryptSecret } from "@backend/lib/acessos/crypto";

const TENANT_ID = "leadforge";
const API_ROOT = "/api/v1";
const REQUEST_TIMEOUT_MS = 10_000;

export type N8nConnectionSource = "settings" | "environment" | null;

interface N8nCredentials {
  baseUrl: string;
  apiKey: string;
  source: Exclude<N8nConnectionSource, null>;
  configurationError?: string;
}

export interface N8nConnectionInfo {
  configured: boolean;
  baseUrl: string;
  hasApiKey: boolean;
  source: N8nConnectionSource;
  configurationError?: string;
}

export interface N8nHealth extends N8nConnectionInfo {
  connected: boolean;
  httpStatus?: number;
  error?: string;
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

function cleanBaseUrl(value: string): string {
  const withoutTrailingSlash = value.trim().replace(/\/+$/, "");
  // Aceita também a URL de raiz da API copiada da documentação do n8n.
  return withoutTrailingSlash.replace(/\/api\/v1$/i, "");
}

export function normalizeN8nBaseUrl(value: string): string {
  return cleanBaseUrl(value);
}

function environmentCredentials(): N8nCredentials | null {
  const baseUrl = cleanBaseUrl(process.env.N8N_BASE_URL ?? "");
  const apiKey = (process.env.N8N_API_KEY ?? "").trim();
  if (!baseUrl && !apiKey) return null;
  return { baseUrl, apiKey, source: "environment" };
}

async function savedCredentials(): Promise<N8nCredentials | null> {
  const saved = await prisma.n8nConnection.findUnique({
    where: { tenantId: TENANT_ID },
  });
  if (!saved) return null;

  const apiKey = decryptSecret(saved.apiKeyEnc);
  return {
    baseUrl: cleanBaseUrl(saved.baseUrl),
    apiKey: apiKey ?? "",
    source: "settings",
    ...(apiKey
      ? {}
      : {
          configurationError:
            "Não foi possível ler a API key salva. Cadastre uma nova chave.",
        }),
  };
}

async function currentCredentials(): Promise<N8nCredentials | null> {
  // Uma configuração explícita no painel prevalece sobre o .env legado.
  return (await savedCredentials()) ?? environmentCredentials();
}

function toInfo(credentials: N8nCredentials | null): N8nConnectionInfo {
  return {
    configured: Boolean(credentials?.baseUrl && credentials.apiKey),
    baseUrl: credentials?.baseUrl ?? "",
    hasApiKey: Boolean(credentials?.apiKey),
    source: credentials?.source ?? null,
    ...(credentials?.configurationError
      ? { configurationError: credentials.configurationError }
      : {}),
  };
}

/** Estado seguro para exibir na tela de Configurações. Nunca inclui a key. */
export async function getN8nConnectionInfo(): Promise<N8nConnectionInfo> {
  return toInfo(await currentCredentials());
}

/** Salva a conexão do n8n sem expor a API key em respostas da API. */
export async function saveN8nConnection(input: {
  baseUrl: string;
  apiKey: string;
}): Promise<N8nConnectionInfo> {
  const baseUrl = cleanBaseUrl(input.baseUrl);
  const apiKey = input.apiKey.trim();
  await prisma.n8nConnection.upsert({
    where: { tenantId: TENANT_ID },
    create: {
      tenantId: TENANT_ID,
      baseUrl,
      apiKeyEnc: encryptSecret(apiKey),
    },
    update: {
      baseUrl,
      apiKeyEnc: encryptSecret(apiKey),
    },
  });
  return {
    configured: true,
    baseUrl,
    hasApiKey: true,
    source: "settings",
  };
}

interface N8nApiResult<T> {
  data: T | null;
  httpStatus?: number;
  error?: string;
}

function messageForStatus(status: number): string {
  if (status === 401) {
    return "A API key foi recusada pelo n8n. Gere uma nova chave em Settings > n8n API e tente novamente.";
  }
  if (status === 403) {
    return "A API key não tem permissão para listar workflows. Libere o escopo workflow:list no n8n.";
  }
  if (status === 404) {
    return "A URL não apontou para a API do n8n. Informe a URL da instância, sem /api/v1.";
  }
  return `O n8n respondeu com HTTP ${status}.`;
}

function messageForFetchError(error: unknown): string {
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return "A conexão com o n8n excedeu 10 segundos. Verifique a URL, DNS, proxy e firewall.";
  }
  return "Não foi possível alcançar o n8n. Verifique a URL, DNS, proxy e firewall.";
}

/**
 * Service token do Cloudflare Access que protege a instância do n8n. Vai só
 * nas chamadas à API REST (/api/v1) e só quando as duas variáveis existem;
 * os webhooks (/webhook/*, triggerWebhook e social-publications/dispatch.ts)
 * nunca recebem estes headers.
 */
function cloudflareAccessHeaders(): Record<string, string> {
  const clientId = (process.env.N8N_CF_ACCESS_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.N8N_CF_ACCESS_CLIENT_SECRET ?? "").trim();
  if (!clientId || !clientSecret) return {};
  return {
    "CF-Access-Client-Id": clientId,
    "CF-Access-Client-Secret": clientSecret,
  };
}

async function api<T>(
  credentials: N8nCredentials,
  path: string,
): Promise<N8nApiResult<T>> {
  try {
    const res = await fetch(`${credentials.baseUrl}${API_ROOT}${path}`, {
      headers: {
        "X-N8N-API-KEY": credentials.apiKey,
        accept: "application/json",
        ...cloudflareAccessHeaders(),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        data: null,
        httpStatus: res.status,
        error: messageForStatus(res.status),
      };
    }
    return { data: (await res.json()) as T, httpStatus: res.status };
  } catch (error) {
    return { data: null, error: messageForFetchError(error) };
  }
}

/** Executa um teste real de leitura, sem alterar nenhum workflow no n8n. */
export async function testN8nConnection(input?: {
  baseUrl?: string;
  apiKey?: string;
}): Promise<N8nHealth> {
  const saved = await currentCredentials();
  const baseUrl = input?.baseUrl
    ? cleanBaseUrl(input.baseUrl)
    : (saved?.baseUrl ?? "");
  const suppliedApiKey = input?.apiKey?.trim() ?? "";
  // Nunca usa uma key já salva com outra URL: isso poderia enviar o segredo a
  // um endereço digitado acidentalmente na tela de teste.
  if (!suppliedApiKey && saved && baseUrl !== saved.baseUrl) {
    return {
      ...toInfo({ baseUrl, apiKey: "", source: saved.source }),
      connected: false,
      error:
        "Informe a API key ao testar uma URL diferente da configuração salva.",
    };
  }
  const apiKey = suppliedApiKey || saved?.apiKey || "";
  const source = suppliedApiKey ? "settings" : (saved?.source ?? null);
  const info = toInfo(
    source
      ? {
          baseUrl,
          apiKey,
          source,
          ...(saved?.configurationError
            ? { configurationError: saved.configurationError }
            : {}),
        }
      : null,
  );

  if (!info.configured) {
    return {
      ...info,
      connected: false,
      error: info.configurationError ?? "Informe a URL e a API key do n8n.",
    };
  }

  const result = await api<{ data: unknown[] }>(
    { baseUrl, apiKey, source: source! },
    "/workflows?limit=1",
  );
  return {
    ...info,
    connected: result.data !== null,
    ...(result.httpStatus ? { httpStatus: result.httpStatus } : {}),
    ...(result.error ? { error: result.error } : {}),
  };
}

/** Conexão salva/configurada e seu estado atual. */
export async function n8nHealth(): Promise<N8nHealth> {
  return testN8nConnection();
}

/** Base usada pelos deep-links para workflows no n8n. */
export async function n8nBaseUrl(): Promise<string> {
  return (await getN8nConnectionInfo()).baseUrl;
}

/** Deep-link para abrir um workflow no n8n. */
export async function n8nWorkflowUrl(
  workflowId: string,
): Promise<string | null> {
  const baseUrl = await n8nBaseUrl();
  return baseUrl ? `${baseUrl}/workflow/${workflowId}` : null;
}

export async function listWorkflows(): Promise<N8nWorkflow[]> {
  const credentials = await currentCredentials();
  if (!credentials?.baseUrl || !credentials.apiKey) return [];
  const result = await api<{
    data: { id: string | number; name: string; active: boolean }[];
  }>(credentials, "/workflows?limit=200");
  if (!result.data?.data) return [];
  return result.data.data.map((workflow) => ({
    id: String(workflow.id),
    name: workflow.name,
    active: Boolean(workflow.active),
  }));
}

interface RawExecution {
  id: string | number;
  workflowId: string | number;
  status?: string;
  finished?: boolean;
  startedAt?: string;
}

function normalizeStatus(execution: RawExecution): N8nExecution["status"] {
  if (execution.status) {
    if (execution.status === "success") return "success";
    if (["error", "failed", "crashed"].includes(execution.status))
      return "error";
    return "running";
  }
  return execution.finished ? "success" : "running";
}

/** Execuções recentes (todas as workflows), mapeadas por workflow. */
export async function recentExecutions(limit = 100): Promise<N8nExecution[]> {
  const credentials = await currentCredentials();
  if (!credentials?.baseUrl || !credentials.apiKey) return [];
  const result = await api<{ data: RawExecution[] }>(
    credentials,
    `/executions?limit=${limit}`,
  );
  if (!result.data?.data) return [];
  return result.data.data.map((execution) => ({
    id: String(execution.id),
    workflowId: String(execution.workflowId),
    status: normalizeStatus(execution),
    startedAt: execution.startedAt ?? null,
  }));
}

/** Última execução por workflowId (para status na lista de automações). */
export async function latestExecutionByWorkflow(): Promise<
  Record<string, N8nExecution>
> {
  const executions = await recentExecutions(100);
  const map: Record<string, N8nExecution> = {};
  for (const execution of executions) {
    if (!map[execution.workflowId]) map[execution.workflowId] = execution;
  }
  return map;
}

/** Dispara um webhook do n8n (trigger). */
export async function triggerWebhook(
  url: string,
  payload: unknown,
): Promise<{ ok: boolean; status: number; error?: string }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload ?? {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return { ok: res.ok, status: res.status };
  } catch (error) {
    return { ok: false, status: 0, error: messageForFetchError(error) };
  }
}
