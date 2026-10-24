/**
 * Cliente HTTP da API Bolten (Beta) — SOMENTE LEITURA (PR 1 da integração;
 * ver docs/architecture/bolten.md). Não existe método de escrita aqui: nada
 * de POST/PATCH/DELETE até o teste real confirmar a documentação.
 *
 * Barreiras, todas no servidor:
 * - base URL fixa (`BOLTEN_BASE_URL`), sem override por env nem por argumento;
 *   ids de path validados (8-4-4-4-12) ANTES de montar a URL — sem SSRF;
 * - `BOLTEN_API_KEY` lida do ambiente, guardada em campo privado, enviada só
 *   no header `Authorization: Bearer` e nunca devolvida, logada ou posta em
 *   mensagem de erro. Sem a chave, `CONFIG_ERROR` e nenhuma chamada sai;
 * - `redirect: "error"` (o header de autenticação nunca segue para outro
 *   host), timeout de 10 s e `cache: "no-store"`;
 * - toda resposta passa por Zod (`schemas.ts`) antes de sair daqui;
 * - toda chamada passa pelo limitador do processo (`throttle.ts`); um 429
 *   pausa as próximas.
 *
 * Log (scope `bolten`): só endpoint lógico, status, duração, código de erro,
 * requestId e ids mascarados. Nunca a chave, nunca o corpo da Bolten.
 */

import type { z } from "zod";
import { log as observabilityLog } from "@backend/lib/observability/logger";
import type { LogInput, LogLevel } from "@backend/lib/observability/types";
import {
  BoltenError,
  boltenRetryDelaySeconds,
  classifyBoltenFailure,
  type BoltenErrorCode,
  type BoltenFailure,
} from "./errors";
import {
  boltenEntitySchemaSchema,
  boltenProjectComponentListSchema,
  boltenProjectListSchema,
  isBoltenId,
  readBoltenApiErrorCode,
  type BoltenEntitySchema,
  type BoltenPagination,
  type BoltenProject,
  type BoltenProjectComponent,
} from "./schemas";
import { getSharedBoltenThrottle, type BoltenThrottle } from "./throttle";

export const BOLTEN_BASE_URL = "https://app.bolten.io";
export const BOLTEN_DEFAULT_TIMEOUT_MS = 10_000;
const LOG_SCOPE = "bolten";

export type BoltenEndpoint =
  | "projects.list"
  | "projects.components"
  | "contacts.schema"
  | "opportunities.schema";

export type BoltenLogger = (level: LogLevel, input: LogInput) => Promise<void>;

export interface BoltenClientOptions {
  /** Padrão: `process.env.BOLTEN_API_KEY`. String vazia = desabilitado. */
  apiKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Padrão: o limitador único do processo. */
  throttle?: BoltenThrottle;
  /** Padrão: o logger técnico (`observability/logger`). */
  logger?: BoltenLogger;
  now?: () => number;
}

export interface BoltenCallOptions {
  /** Correlação com a requisição/rotina que originou a chamada. */
  requestId?: string;
}

/**
 * Projects e Components respondem paginados, mas a doc não declara
 * `page`/`limit` como parâmetro dessas duas rotas — não inventamos. Lemos a
 * primeira página e `truncated` avisa quando o `total` passa do que veio.
 */
export interface BoltenPage<T> {
  items: T[];
  pagination: BoltenPagination;
  truncated: boolean;
}

/** Id da Bolten para log: o começo basta para correlacionar. */
export function maskBoltenId(id: string): string {
  return `${id.slice(0, 8)}…`;
}

/** O que os helpers de log precisam — independe do tipo da resposta. */
type LogContext = Pick<
  ReadSpec<unknown>,
  "endpoint" | "pathTemplate" | "logIds" | "requestId"
>;

interface ReadSpec<T> {
  endpoint: BoltenEndpoint;
  /** Caminho real, com ids já validados. */
  path: string;
  /** Caminho com placeholders — é o que vai para o log. */
  pathTemplate: string;
  schema: z.ZodType<T>;
  /** Ids desta chamada, já mascarados, para o log. */
  logIds: Record<string, string>;
  summarize: (data: T) => Record<string, unknown>;
  requestId?: string;
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}

async function readJsonSafely(response: Response): Promise<unknown> {
  try {
    return JSON.parse(await response.text());
  } catch {
    return undefined;
  }
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Corpo já consumido ou indisponível — nada a liberar.
  }
}

function toPage<T>(data: {
  items: T[];
  pagination: BoltenPagination;
}): BoltenPage<T> {
  return {
    items: data.items,
    pagination: data.pagination,
    truncated: data.pagination.total > data.items.length,
  };
}

export class BoltenClient {
  readonly #apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly throttle: BoltenThrottle;
  private readonly logger: BoltenLogger;
  private readonly now: () => number;

  constructor(options: BoltenClientOptions = {}) {
    this.#apiKey = (options.apiKey ?? process.env.BOLTEN_API_KEY ?? "").trim();
    this.timeoutMs = options.timeoutMs ?? BOLTEN_DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.throttle = options.throttle ?? getSharedBoltenThrottle();
    this.logger = options.logger ?? observabilityLog;
    this.now = options.now ?? Date.now;
  }

  /** Há credencial no servidor? Só o booleano — nunca a chave. */
  isConfigured(): boolean {
    return this.#apiKey.length > 0;
  }

  /** `GET /clients/api/v1/projects` — projetos que a chave alcança. */
  async listProjects(
    options: BoltenCallOptions = {},
  ): Promise<BoltenPage<BoltenProject>> {
    const data = await this.read({
      endpoint: "projects.list",
      path: "/clients/api/v1/projects",
      pathTemplate: "/clients/api/v1/projects",
      schema: boltenProjectListSchema,
      logIds: {},
      summarize: (list) => ({
        items: list.items.length,
        total: list.pagination.total,
      }),
      requestId: options.requestId,
    });
    return toPage(data);
  }

  /** `GET /clients/api/v1/projects/{project_id}/components` — módulos do projeto. */
  async listProjectComponents(
    projectId: string,
    options: BoltenCallOptions = {},
  ): Promise<BoltenPage<BoltenProjectComponent>> {
    const id = this.requireId(projectId);
    const data = await this.read({
      endpoint: "projects.components",
      path: `/clients/api/v1/projects/${encodeURIComponent(id)}/components`,
      pathTemplate: "/clients/api/v1/projects/{project_id}/components",
      schema: boltenProjectComponentListSchema,
      logIds: { projectId: maskBoltenId(id) },
      summarize: (list) => ({
        items: list.items.length,
        total: list.pagination.total,
      }),
      requestId: options.requestId,
    });
    return toPage(data);
  }

  /** `GET /contact/api/v1/{component_id}/schema` — campos de Contacts. */
  async getContactsSchema(
    componentId: string,
    options: BoltenCallOptions = {},
  ): Promise<BoltenEntitySchema> {
    const id = this.requireId(componentId);
    return this.read({
      endpoint: "contacts.schema",
      path: `/contact/api/v1/${encodeURIComponent(id)}/schema`,
      pathTemplate: "/contact/api/v1/{component_id}/schema",
      schema: boltenEntitySchemaSchema,
      logIds: { componentId: maskBoltenId(id) },
      summarize: (schema) => ({ attributes: schema.attributes.length }),
      requestId: options.requestId,
    });
  }

  /** `GET /kanban/api/v1/{component_id}/schema` — campos de Opportunities. */
  async getOpportunitiesSchema(
    componentId: string,
    options: BoltenCallOptions = {},
  ): Promise<BoltenEntitySchema> {
    const id = this.requireId(componentId);
    return this.read({
      endpoint: "opportunities.schema",
      path: `/kanban/api/v1/${encodeURIComponent(id)}/schema`,
      pathTemplate: "/kanban/api/v1/{component_id}/schema",
      schema: boltenEntitySchemaSchema,
      logIds: { componentId: maskBoltenId(id) },
      summarize: (schema) => ({ attributes: schema.attributes.length }),
      requestId: options.requestId,
    });
  }

  /** Recusa antes de qualquer rede: o id entra no path da URL. */
  private requireId(value: string): string {
    if (!isBoltenId(value)) {
      throw new BoltenError({ code: "VALIDATION_ERROR" });
    }
    return value;
  }

  private async read<T>(spec: ReadSpec<T>): Promise<T> {
    if (!this.isConfigured()) {
      throw new BoltenError({ code: "CONFIG_ERROR" });
    }

    try {
      await this.throttle.acquire();
    } catch (error) {
      if (error instanceof BoltenError) {
        await this.emit("WARN", "bolten.rate_limit", error.message, spec, {
          code: error.code,
          local: true,
          retryAfterSeconds: error.retryAfterSeconds,
        });
      }
      throw error;
    }

    const startedAt = this.now();
    let response: Response;
    try {
      response = await this.fetchImpl(`${BOLTEN_BASE_URL}${spec.path}`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.#apiKey}`,
          Accept: "application/json",
        },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      // O erro do fetch não vai para o log: o que importa é o tipo da falha.
      const failure: BoltenFailure = isTimeoutError(error)
        ? { kind: "timeout" }
        : { kind: "network" };
      throw await this.fail(spec, failure, startedAt);
    }

    if (
      response.redirected ||
      (response.status >= 300 && response.status < 400)
    ) {
      // Com `redirect: "error"` um fetch conforme nem chega aqui; é a defesa
      // para um fetch que siga o redirect assim mesmo.
      await discardBody(response);
      throw await this.fail(
        spec,
        { kind: "http", status: response.status },
        startedAt,
        {
          forceCode: "REMOTE_ERROR",
          message: "A Bolten redirecionou a requisição; redirect é recusado.",
        },
      );
    }

    if (!response.ok) {
      const body = await readJsonSafely(response);
      throw await this.fail(
        spec,
        { kind: "http", status: response.status },
        startedAt,
        {
          retryAfterHeader: response.headers.get("retry-after"),
          boltenErrorCode: readBoltenApiErrorCode(body),
        },
      );
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      // O timeout também corta a leitura do corpo: isso é demora, não
      // resposta malformada.
      if (isTimeoutError(error)) {
        throw await this.fail(spec, { kind: "timeout" }, startedAt);
      }
      throw await this.invalid(spec, response.status, startedAt, "json");
    }
    const parsed = spec.schema.safeParse(body);
    if (!parsed.success) {
      throw await this.invalid(
        spec,
        response.status,
        startedAt,
        "schema",
        parsed.error.issues,
      );
    }

    await this.emit(
      "INFO",
      "bolten.read.success",
      "Leitura Bolten concluída.",
      spec,
      {
        httpStatus: response.status,
        durationMs: this.now() - startedAt,
        ...spec.summarize(parsed.data),
      },
    );
    return parsed.data;
  }

  private async fail(
    spec: LogContext,
    failure: BoltenFailure,
    startedAt: number,
    extra: {
      retryAfterHeader?: string | null;
      boltenErrorCode?: string;
      forceCode?: BoltenErrorCode;
      message?: string;
    } = {},
  ): Promise<BoltenError> {
    const classified = classifyBoltenFailure(failure, "read");
    const code = extra.forceCode ?? classified.code;
    const retryable = extra.forceCode ? false : classified.retryable;
    const httpStatus = failure.kind === "http" ? failure.status : undefined;
    const error = new BoltenError({
      code,
      httpStatus,
      retryable,
      retryAfterSeconds: retryable
        ? boltenRetryDelaySeconds(extra.retryAfterHeader, this.now())
        : null,
      boltenErrorCode: extra.boltenErrorCode,
      message: extra.message,
    });

    if (code === "RATE_LIMIT" && error.retryAfterSeconds != null) {
      this.throttle.coolDown(error.retryAfterSeconds);
    }

    const [level, action]: [LogLevel, string] =
      code === "AUTH_ERROR"
        ? ["CRITICAL", "bolten.auth_error"]
        : code === "FORBIDDEN"
          ? ["ERROR", "bolten.auth_error"]
          : code === "RATE_LIMIT"
            ? ["WARN", "bolten.rate_limit"]
            : [retryable ? "WARN" : "ERROR", "bolten.read.failure"];

    await this.emit(level, action, error.message, spec, {
      code,
      failure: failure.kind,
      httpStatus,
      durationMs: this.now() - startedAt,
      retryable,
      retryAfterSeconds: error.retryAfterSeconds,
      boltenErrorCode: error.boltenErrorCode,
    });
    return error;
  }

  private async invalid(
    spec: LogContext,
    httpStatus: number,
    startedAt: number,
    reason: "json" | "schema",
    issues: ReadonlyArray<{
      path: ReadonlyArray<PropertyKey>;
      code: string;
    }> = [],
  ): Promise<BoltenError> {
    const error = new BoltenError({ code: "INVALID_RESPONSE", httpStatus });
    await this.emit("WARN", "bolten.invalid_response", error.message, spec, {
      code: error.code,
      httpStatus,
      durationMs: this.now() - startedAt,
      reason,
      // Só ONDE divergiu (caminho do campo e tipo da regra) — nunca o valor.
      issues: issues.slice(0, 5).map((issue) => ({
        path: issue.path.map(String).join("."),
        rule: issue.code,
      })),
      issueCount: issues.length,
    });
    return error;
  }

  private async emit(
    level: LogLevel,
    action: string,
    message: string,
    spec: LogContext,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.logger(level, {
        scope: LOG_SCOPE,
        action,
        message,
        requestId: spec.requestId,
        method: "GET",
        path: spec.pathTemplate,
        statusCode:
          typeof metadata.httpStatus === "number"
            ? metadata.httpStatus
            : undefined,
        metadata: { endpoint: spec.endpoint, ...spec.logIds, ...metadata },
      });
    } catch {
      // O logger padrão nunca lança; um injetado também não pode derrubar a leitura.
    }
  }
}
