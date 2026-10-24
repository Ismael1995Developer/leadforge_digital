/**
 * Estado operacional do Postiz para um cliente, em UM lugar só.
 *
 * Existe porque três telas (Integrações, Publicações, Calendário) precisam
 * responder a mesma pergunta — "esse cliente pode publicar agora?" — e a
 * resposta depende de cinco coisas independentes. Duplicar esse encadeamento
 * em cada componente é como as telas passam a discordar entre si.
 *
 * A distinção que mais importa aqui: **credencial global** (a LeadForge tem
 * `POSTIZ_API_KEY`?) não é a mesma coisa que **cliente pronto** (contratou,
 * tem grupo vinculado, tem conta escolhida por rede). São problemas de donos
 * diferentes: o primeiro é de infraestrutura, o segundo é de configuração da
 * conta do cliente. A UI precisa dizer qual dos dois está faltando.
 *
 * Função pura: recebe o DTO da rota e devolve rótulo, tom, descrição e as
 * ações que fazem sentido naquele estado — nada de fetch, nada de React.
 */

import type { PostizChannelSelections } from "./postiz-channels";

/**
 * Só o que o cálculo de estado realmente lê de um canal. Deliberadamente mais
 * estreito que `SocialPublishingChannel`: assim a UI pode passar seu próprio
 * tipo local (sem `picture`/`status`) sem precisar inventar campos.
 */
export interface StatusChannel {
  externalIntegrationId: string;
  network: "FACEBOOK" | "INSTAGRAM" | "UNSUPPORTED";
  connected: boolean;
  supported: boolean;
}

export type PostizStatusKind =
  /** A LeadForge não tem credencial Postiz no servidor. Problema de infra. */
  | "PROVIDER_NOT_CONFIGURED"
  /** Cliente não contratou publicação social. Problema comercial. */
  | "NO_ENTITLEMENT"
  /** Nunca foi vinculado a um grupo Postiz. */
  | "NO_GROUP"
  /** Vinculado, mas publicando pelo fluxo legado (n8n/Meta). */
  | "LEGACY"
  /** Opt-in feito, mas a API do Postiz não respondeu agora. */
  | "PROVIDER_UNAVAILABLE"
  /** Grupo sem nenhuma conta publicável. */
  | "NO_CHANNELS"
  /** Há contas, mas nenhuma foi escolhida — publicar está bloqueado. */
  | "NEEDS_SELECTION"
  /** Tudo pronto. */
  | "READY";

export type PostizStatusTone = "ok" | "warn" | "error" | "neutral";

export type PostizActionKind =
  | "link-group"
  | "configure-channels"
  | "test-connection"
  | "contract-required";

export interface PostizAction {
  kind: PostizActionKind;
  label: string;
  /** false = mostrar desabilitado, com o motivo em `disabledReason`. */
  enabled: boolean;
  disabledReason?: string;
}

export interface PostizUiStatus {
  kind: PostizStatusKind;
  /** Rótulo curto do badge. */
  label: string;
  tone: PostizStatusTone;
  /** Uma frase dizendo o que está faltando e de quem é a ação. */
  description: string;
  /** Pode publicar por este provider agora? */
  canPublish: boolean;
  /** "Postiz" ou "Legado (N8N/Meta)" — o motor que executa este cliente. */
  providerLabel: string;
  actions: PostizAction[];
}

export interface PostizStatusInput {
  provider: "LEGACY" | "POSTIZ";
  configured: boolean;
  entitlement: "ACTIVE" | "INACTIVE";
  globalConfigured: boolean;
  available: boolean;
  channels: StatusChannel[];
  selections: PostizChannelSelections;
  error?: { status: string; message: string } | null;
}

export const POSTIZ_PROVIDER_LABEL = "Postiz";
export const LEGACY_PROVIDER_LABEL = "Legado (N8N/Meta)";

const CONFIGURE: PostizAction = {
  kind: "configure-channels",
  label: "Configurar canais",
  enabled: true,
};
const LINK_GROUP: PostizAction = {
  kind: "link-group",
  label: "Vincular cliente",
  enabled: true,
};
const TEST: PostizAction = {
  kind: "test-connection",
  label: "Testar conexão",
  enabled: true,
};

/** Redes que o provider sabe publicar e que estão conectadas no Postiz. */
export function usableChannels<T extends StatusChannel>(channels: T[]): T[] {
  return channels.filter((channel) => channel.supported && channel.connected);
}

export function resolvePostizStatus(input: PostizStatusInput): PostizUiStatus {
  const providerLabel =
    input.provider === "POSTIZ" ? POSTIZ_PROVIDER_LABEL : LEGACY_PROVIDER_LABEL;

  // 1. Comercial primeiro: sem contrato, nada mais importa e a ação não é
  //    técnica — é do Comercial.
  if (input.entitlement === "INACTIVE") {
    return {
      kind: "NO_ENTITLEMENT",
      label: "Sem contratação",
      tone: "neutral",
      description:
        "Publicação automatizada não contratada. O recurso necessário é “Publicação Automatizada em Redes Sociais”.",
      canPublish: false,
      providerLabel: LEGACY_PROVIDER_LABEL,
      actions: [
        {
          kind: "contract-required",
          label: "Contratação necessária",
          enabled: false,
          disabledReason:
            "Ative o recurso no contrato do cliente (Comercial) para liberar a publicação.",
        },
      ],
    };
  }

  // 2. Infra: sem credencial da agência nada pode ser configurado nem testado.
  if (!input.globalConfigured) {
    return {
      kind: "PROVIDER_NOT_CONFIGURED",
      label: "Postiz indisponível",
      tone: "error",
      description:
        "A LeadForge não tem credencial do Postiz configurada no servidor. Configure POSTIZ_API_KEY no ambiente para liberar a integração.",
      canPublish: false,
      providerLabel,
      actions: [],
    };
  }

  // 3. Caminho legado — preservado de propósito, não é erro.
  if (input.provider === "LEGACY") {
    return input.configured
      ? {
          kind: "LEGACY",
          label: "Legado",
          tone: "neutral",
          description:
            "Este cliente está vinculado ao Postiz, mas publicando pelo fluxo legado (N8N/Meta). Ative o Postiz para trocar o motor.",
          canPublish: false,
          providerLabel: LEGACY_PROVIDER_LABEL,
          actions: [LINK_GROUP],
        }
      : {
          kind: "NO_GROUP",
          label: "Sem grupo",
          tone: "warn",
          description:
            "Este cliente ainda não foi vinculado a um grupo do Postiz. Publicação segue pelo fluxo legado (N8N/Meta).",
          canPublish: false,
          providerLabel: LEGACY_PROVIDER_LABEL,
          actions: [LINK_GROUP],
        };
  }

  // 4. Opt-in POSTIZ feito — daqui pra baixo o motor é o Postiz.
  if (!input.available) {
    return {
      kind: "PROVIDER_UNAVAILABLE",
      label: "Postiz indisponível",
      tone: "error",
      description:
        input.error?.message ??
        "Não foi possível falar com o Postiz agora. As publicações ficam paradas até a conexão voltar.",
      canPublish: false,
      providerLabel,
      actions: [TEST],
    };
  }

  const usable = usableChannels(input.channels);
  if (usable.length === 0) {
    return {
      kind: "NO_CHANNELS",
      label: "Sem canais",
      tone: "warn",
      description:
        "O grupo deste cliente não tem nenhuma conta conectada e publicável no Postiz. Conecte as contas no Postiz e recarregue.",
      canPublish: false,
      providerLabel,
      actions: [TEST],
    };
  }

  const chosen = usable.filter(
    (channel) =>
      channel.network !== "UNSUPPORTED" &&
      input.selections[channel.network]?.externalIntegrationId ===
        channel.externalIntegrationId,
  );
  if (chosen.length === 0) {
    return {
      kind: "NEEDS_SELECTION",
      label: "Canais não escolhidos",
      tone: "warn",
      description:
        usable.length > 1
          ? `Há ${usable.length} contas disponíveis no grupo e nenhuma escolhida. Escolha qual conta publica em cada rede.`
          : "Há uma conta disponível no grupo, mas ela ainda precisa ser confirmada. Nenhuma conta é escolhida automaticamente.",
      canPublish: false,
      providerLabel,
      actions: [CONFIGURE],
    };
  }

  return {
    kind: "READY",
    label: "Pronto para publicar",
    tone: "ok",
    description: `Publicando pelo Postiz em ${chosen.length} ${chosen.length === 1 ? "canal" : "canais"}.`,
    canPublish: true,
    providerLabel,
    actions: [CONFIGURE, TEST],
  };
}

// ---------------------------------------------------------------------------
// Status por publicação (job) — rótulos humanos
// ---------------------------------------------------------------------------

/** Marca de resultado incerto gravada por `postiz-publish.ts`. */
export const OUTCOME_UNKNOWN_CODE = "POSTIZ_OUTCOME_UNKNOWN";

export type JobDisplayKind =
  | "AGENDADO"
  | "PUBLICANDO"
  | "PUBLICADO"
  | "FALHA"
  | "RESULTADO_INCERTO";

export interface JobDisplayStatus {
  kind: JobDisplayKind;
  label: string;
  tone: PostizStatusTone;
  /** Só o resultado incerto libera a reconciliação. */
  canReconcile: boolean;
  /** Retry cego nunca é oferecido em resultado incerto. */
  canRetry: boolean;
  canPublishNow: boolean;
}

export function resolveJobDisplayStatus(job: {
  status: "AGENDADO" | "PROCESSANDO" | "PUBLICADO" | "FALHA";
  lastErrorCode?: string | null;
}): JobDisplayStatus {
  // O resultado incerto se disfarça de FALHA no banco; é o lastErrorCode que
  // distingue, e a diferença é crítica: aqui republicar pode duplicar o post.
  if (job.status === "FALHA" && job.lastErrorCode === OUTCOME_UNKNOWN_CODE) {
    return {
      kind: "RESULTADO_INCERTO",
      label: "Resultado incerto",
      tone: "warn",
      canReconcile: true,
      canRetry: false,
      canPublishNow: false,
    };
  }
  switch (job.status) {
    case "PUBLICADO":
      return {
        kind: "PUBLICADO",
        label: "Publicado",
        tone: "ok",
        canReconcile: false,
        canRetry: false,
        canPublishNow: false,
      };
    case "PROCESSANDO":
      return {
        kind: "PUBLICANDO",
        label: "Publicando",
        tone: "warn",
        canReconcile: false,
        canRetry: false,
        canPublishNow: false,
      };
    case "FALHA":
      return {
        kind: "FALHA",
        label: "Falha",
        tone: "error",
        canReconcile: false,
        canRetry: true,
        canPublishNow: false,
      };
    default:
      return {
        kind: "AGENDADO",
        label: "Agendado",
        tone: "neutral",
        canReconcile: false,
        canRetry: false,
        canPublishNow: true,
      };
  }
}

/**
 * Mensagem humana para o erro de um job. O backend já sanitiza, mas os códigos
 * `POSTIZ_*` são técnicos; aqui viram frase de operador. Nunca devolve corpo
 * HTTP, header, token ou id técnico.
 */
export function humanJobError(
  code: string | null | undefined,
  fallbackMessage: string | null | undefined,
): string | null {
  switch (code) {
    case OUTCOME_UNKNOWN_CODE:
      return "Não foi possível confirmar se a publicação foi concluída.";
    case "POSTIZ_RECONCILIADO_NAO_PUBLICADO":
      return "Conferido no Postiz: a publicação não saiu. Pode tentar novamente.";
    case "POSTIZ_AUTH":
      return "A credencial do Postiz foi recusada.";
    case "POSTIZ_FORBIDDEN":
      return "A credencial do Postiz não tem acesso a esta conta.";
    case "POSTIZ_NOT_FOUND":
      return "A conta escolhida não foi encontrada no Postiz.";
    case "POSTIZ_RATE_LIMIT":
      return "Limite temporário da API do Postiz. Tente novamente em alguns minutos.";
    case "POSTIZ_NETWORK":
      return "Não foi possível alcançar o Postiz.";
    case "POSTIZ_NOT_CONFIGURED":
      return "Integração do Postiz não configurada no servidor.";
    case "POSTIZ_BAD_REQUEST":
      return fallbackMessage ?? "O Postiz recusou a publicação.";
    default:
      return fallbackMessage ?? null;
  }
}
