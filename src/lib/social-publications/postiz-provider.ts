import { z } from "zod";
import type {
  CreateTextPostInput,
  CreateTextPostResult,
  SocialPublishingChannel,
  SocialPublishingConnectionResult,
  SocialPublishingNetwork,
  SocialPublishingProvider,
} from "./provider";

const DEFAULT_BASE_URL = "https://api.postiz.com";
const API_ROOT = "/public/v1";
const DEFAULT_TIMEOUT_MS = 10_000;

const groupSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
});

const integrationSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  identifier: z.string().min(1),
  picture: z.string().nullable().optional(),
  disabled: z.boolean().optional().default(false),
  profile: z.string().nullable().optional(),
  customer: z
    .object({ id: z.string().min(1), name: z.string().optional() })
    .nullable()
    .optional(),
});

const createPostResponseSchema = z
  .array(
    z.object({
      postId: z.string().min(1),
      integration: z.string().min(1),
    }),
  )
  .min(1);

/**
 * Leitura de posts já existentes, usada só na reconciliação de resultado
 * incerto. O schema é deliberadamente tolerante nos campos acessórios e
 * estrito no `id`: o que não parsear virá como erro de formato e a
 * reconciliação mantém o job BLOQUEADO (nunca "não publicou" por falta de
 * dado).
 *
 * Contrato verificado contra a API real (2026-09-14): a resposta NÃO é um
 * array na raiz, é `{ posts: [...] }`, e `startDate`/`endDate` em ISO 8601
 * são OBRIGATÓRIOS — sem eles a API devolve 400 com
 * "startDate must be a valid ISO 8601 date string".
 */
const remotePostSchema = z.object({
  id: z.string().min(1),
  content: z.string().nullable().optional(),
  publishDate: z.string().nullable().optional(),
  integration: z
    .union([z.string(), z.object({ id: z.string().min(1) }).passthrough()])
    .nullable()
    .optional(),
  integrationId: z.string().nullable().optional(),
});

/** Envelope real de `GET /posts`. Um array na raiz também é aceito para não
 *  quebrar se a API voltar a mudar de forma. */
const remotePostListSchema = z.union([
  z.object({ posts: z.array(remotePostSchema) }),
  z.array(remotePostSchema).transform((posts) => ({ posts })),
]);

export interface PostizRemotePost {
  id: string;
  content: string | null;
  integrationId: string | null;
  publishedAt: Date | null;
}

/** Janela obrigatória da consulta de posts. */
export interface PostizPostWindow {
  from: Date;
  to: Date;
}

function remoteIntegrationId(
  parsed: z.infer<typeof remotePostSchema>,
): string | null {
  if (typeof parsed.integration === "string") return parsed.integration;
  if (parsed.integration && typeof parsed.integration === "object") {
    return parsed.integration.id;
  }
  return parsed.integrationId ?? null;
}

function remoteDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export type PostizProviderErrorCode =
  | "NOT_CONFIGURED"
  | "AUTH"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "RATE_LIMIT"
  | "BAD_REQUEST"
  | "PROVIDER"
  | "NETWORK";

export class PostizProviderError extends Error {
  constructor(
    readonly code: PostizProviderErrorCode,
    message: string,
    readonly httpStatus?: number,
    /** Em escrita, erro de rede pode acontecer depois de o provider aceitar o post. */
    readonly outcomeUnknown = false,
  ) {
    super(message);
    this.name = "PostizProviderError";
  }
}

export interface PostizGroup {
  id: string;
  name: string;
}

interface PostizProviderOptions {
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

function normalizeBaseUrl(value: string): string {
  const url = new URL(value.trim());
  if (url.protocol !== "https:") {
    throw new Error("POSTIZ_BASE_URL precisa usar HTTPS.");
  }
  if (url.username || url.password) {
    throw new Error("POSTIZ_BASE_URL não pode conter credenciais.");
  }
  url.pathname = url.pathname.replace(/\/+$/, "").replace(/\/public\/v1$/i, "");
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

function safeBaseUrl(value: string): string | null {
  try {
    return normalizeBaseUrl(value);
  } catch {
    return null;
  }
}

/**
 * `isWrite` decide se a falha deixa o resultado INCERTO. Um 4xx é recusa
 * antes de criar (nada foi publicado); um 5xx numa escrita é ambíguo — o
 * Postiz pode ter criado o post e falhado depois, então repetir duplicaria a
 * publicação. A API pública não expõe chave de idempotência nem consulta por
 * referência, então o único caminho seguro é marcar como incerto e exigir
 * conferência humana.
 */
function errorForHttpStatus(
  status: number,
  isWrite = false,
): PostizProviderError {
  if (status === 401) {
    return new PostizProviderError(
      "AUTH",
      "A credencial Postiz foi recusada.",
      status,
    );
  }
  if (status === 403) {
    return new PostizProviderError(
      "FORBIDDEN",
      "A credencial Postiz não tem acesso ao recurso.",
      status,
    );
  }
  if (status === 404) {
    return new PostizProviderError(
      "NOT_FOUND",
      "O recurso solicitado não foi encontrado no Postiz.",
      status,
    );
  }
  if (status === 429) {
    return new PostizProviderError(
      "RATE_LIMIT",
      "O limite temporário da API Postiz foi atingido.",
      status,
    );
  }
  if (status >= 500) {
    return new PostizProviderError(
      "PROVIDER",
      "O Postiz está temporariamente indisponível.",
      status,
      isWrite,
    );
  }
  return new PostizProviderError(
    "BAD_REQUEST",
    "O Postiz recusou a solicitação.",
    status,
  );
}

function networkError(isWrite: boolean): PostizProviderError {
  return new PostizProviderError(
    "NETWORK",
    "Não foi possível alcançar o Postiz.",
    undefined,
    isWrite,
  );
}

function mapNetwork(identifier: string): SocialPublishingNetwork {
  if (identifier === "facebook") return "FACEBOOK";
  if (identifier === "instagram" || identifier === "instagram-standalone") {
    return "INSTAGRAM";
  }
  return "UNSUPPORTED";
}

function safePicture(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export class PostizProvider implements SocialPublishingProvider {
  readonly kind = "POSTIZ" as const;
  private readonly baseUrl: string | null;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;

  constructor(options: PostizProviderOptions = {}) {
    this.baseUrl = safeBaseUrl(
      options.baseUrl ?? process.env.POSTIZ_BASE_URL ?? DEFAULT_BASE_URL,
    );
    this.apiKey = (options.apiKey ?? process.env.POSTIZ_API_KEY ?? "").trim();
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * A conta Postiz da agência tem credencial no servidor? Checagem local, sem
   * rede — serve pra UI distinguir "Postiz não configurado na LeadForge" de
   * "cliente ainda não configurado", que são problemas de dono diferente.
   * Nunca expõe a chave, só o booleano.
   */
  isConfigured(): boolean {
    return Boolean(this.baseUrl && this.apiKey);
  }

  private assertConfigured(): { baseUrl: string; apiKey: string } {
    if (!this.baseUrl || !this.apiKey) {
      throw new PostizProviderError(
        "NOT_CONFIGURED",
        "Configure POSTIZ_BASE_URL e POSTIZ_API_KEY no servidor.",
      );
    }
    return { baseUrl: this.baseUrl, apiKey: this.apiKey };
  }

  private async request(path: string, init?: RequestInit): Promise<unknown> {
    const credentials = this.assertConfigured();
    const isWrite = Boolean(init?.method && init.method !== "GET");
    let response: Response;
    try {
      response = await this.fetchImpl(
        `${credentials.baseUrl}${API_ROOT}${path}`,
        {
          ...init,
          headers: {
            Authorization: credentials.apiKey,
            accept: "application/json",
            ...init?.headers,
          },
          cache: "no-store",
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
    } catch {
      throw networkError(isWrite);
    }
    if (!response.ok) throw errorForHttpStatus(response.status, isWrite);
    try {
      return await response.json();
    } catch {
      throw new PostizProviderError(
        "PROVIDER",
        "O Postiz respondeu em um formato inesperado.",
        response.status,
        isWrite,
      );
    }
  }

  async testConnection(): Promise<SocialPublishingConnectionResult> {
    try {
      const payload = await this.request("/integrations");
      if (!Array.isArray(payload)) {
        throw new PostizProviderError(
          "PROVIDER",
          "O Postiz respondeu em um formato inesperado.",
        );
      }
      return {
        connected: true,
        status: "CONNECTED",
        message: "Conexão Postiz válida.",
      };
    } catch (error) {
      const safeError =
        error instanceof PostizProviderError
          ? error
          : new PostizProviderError(
              "PROVIDER",
              "Não foi possível validar a conexão Postiz.",
            );
      return {
        connected: false,
        status: safeError.code === "BAD_REQUEST" ? "PROVIDER" : safeError.code,
        message: safeError.message,
      };
    }
  }

  async listGroups(): Promise<PostizGroup[]> {
    const parsed = z
      .array(groupSchema)
      .safeParse(await this.request("/groups"));
    if (!parsed.success) {
      throw new PostizProviderError(
        "PROVIDER",
        "O Postiz respondeu em um formato inesperado.",
      );
    }
    return parsed.data;
  }

  async listChannels(groupId: string): Promise<SocialPublishingChannel[]> {
    const normalizedGroupId = groupId.trim();
    if (!normalizedGroupId) {
      throw new PostizProviderError(
        "BAD_REQUEST",
        "O grupo Postiz não foi configurado.",
      );
    }
    const query = new URLSearchParams({ group: normalizedGroupId });
    const parsed = z
      .array(integrationSchema)
      .safeParse(await this.request(`/integrations?${query.toString()}`));
    if (!parsed.success) {
      throw new PostizProviderError(
        "PROVIDER",
        "O Postiz respondeu em um formato inesperado.",
      );
    }

    return parsed.data
      .filter((integration) => integration.customer?.id === normalizedGroupId)
      .map((integration) => {
        const network = mapNetwork(integration.identifier);
        const connected = !integration.disabled;
        return {
          externalIntegrationId: integration.id,
          provider: integration.identifier,
          network,
          displayName:
            integration.name?.trim() ||
            integration.profile?.trim() ||
            "Canal conectado",
          picture: safePicture(integration.picture),
          connected,
          status: connected ? "CONNECTED" : "DISABLED",
          supported: network !== "UNSUPPORTED",
        };
      });
  }

  /**
   * Posts já conhecidos pelo Postiz na janela informada. Somente leitura,
   * usada apenas na reconciliação. A janela é obrigatória pela API (400 sem
   * ela); o casamento por integração/conteúdo/data continua do nosso lado.
   */
  async listRecentPosts(window: PostizPostWindow): Promise<PostizRemotePost[]> {
    const query = new URLSearchParams({
      startDate: window.from.toISOString(),
      endDate: window.to.toISOString(),
    });
    const parsed = remotePostListSchema.safeParse(
      await this.request(`/posts?${query.toString()}`),
    );
    if (!parsed.success) {
      throw new PostizProviderError(
        "PROVIDER",
        "O Postiz respondeu em um formato inesperado.",
      );
    }
    return parsed.data.posts.map((post) => ({
      id: post.id,
      content: post.content ?? null,
      integrationId: remoteIntegrationId(post),
      publishedAt: remoteDate(post.publishDate),
    }));
  }

  /**
   * Envia uma única vez. Se houver timeout/erro de rede, `outcomeUnknown=true`:
   * o chamador deve reconciliar no Postiz antes de qualquer nova tentativa.
   */
  async createTextPost(
    input: CreateTextPostInput,
  ): Promise<CreateTextPostResult> {
    const content = input.content.trim();
    const integrationId = input.externalIntegrationId.trim();
    if (!content || !integrationId || input.network !== "FACEBOOK") {
      throw new PostizProviderError(
        "BAD_REQUEST",
        "A publicação de texto exige conteúdo e um canal Facebook válido.",
      );
    }

    const payload = {
      type: input.publishAt ? "schedule" : "now",
      date: (input.publishAt ?? this.now()).toISOString(),
      shortLink: false,
      tags: [],
      posts: [
        {
          integration: { id: integrationId },
          value: [{ content, image: [] }],
          settings: { __type: "facebook" },
        },
      ],
    };
    const parsed = createPostResponseSchema.safeParse(
      await this.request("/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    );
    if (!parsed.success) {
      throw new PostizProviderError(
        "PROVIDER",
        "O Postiz não confirmou a criação da publicação.",
        undefined,
        true,
      );
    }
    return {
      externalPostId: parsed.data[0].postId,
      externalIntegrationId: parsed.data[0].integration,
      status: "SUBMITTED",
    };
  }
}
