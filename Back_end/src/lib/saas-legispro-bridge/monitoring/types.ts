/**
 * Feature-063 — monitoramento SIJ do LegisPro: estados, ações da equipe e o
 * que cada ação manda ao LegisPro (ponte v1). Funções PURAS, sem banco.
 *
 * Contrato: `docs/monitoramento-juridico/LEADFORGE-CONTRACT.md` (repositório
 * legispro). Regra que não se negocia: a OAB só fica ACTIVE no LegisPro pela
 * ação `ativar`, que exige o cadastro no fornecedor já registrado
 * (`cadastrado`) e a confirmação explícita do cadastro efetivo.
 */

export const MONITORING_STATUSES = [
  "NEW",
  "IN_PROGRESS",
  "WAITING_INFO",
  "REGISTERED_AT_VENDOR",
  "ACTIVATED",
  "DEACTIVATED",
  "FAILED",
  "SUSPENDED",
  "CANCELLED",
] as const;
export type MonitoringStatus = (typeof MONITORING_STATUSES)[number];

/** Em atendimento (contam prazo e aparecem na fila). */
export const OPEN_STATUSES: readonly MonitoringStatus[] = [
  "NEW",
  "IN_PROGRESS",
  "WAITING_INFO",
  "REGISTERED_AT_VENDOR",
];

export const MONITORING_STATUS_LABEL: Record<MonitoringStatus, string> = {
  NEW: "Nova",
  IN_PROGRESS: "Em atendimento",
  WAITING_INFO: "Aguardando informações",
  REGISTERED_AT_VENDOR: "Cadastrada no SIJ",
  ACTIVATED: "Ativa",
  DEACTIVATED: "Removida do SIJ",
  FAILED: "Falha",
  SUSPENDED: "Suspensa",
  CANCELLED: "Cancelada",
};

export type MonitoringOperation = "ACTIVATE" | "DEACTIVATE";

export const MONITORING_ACTIONS = [
  "iniciar",
  "pedir-informacoes",
  "cadastrado",
  "ativar",
  "desativado",
  "falha",
  "liberar-retro",
  "suspender",
  "cancelar",
] as const;
export type MonitoringAction = (typeof MONITORING_ACTIONS)[number];

/** Ação da ponte v1 do LegisPro (`POST /activation-requests/:id/:acao`). */
export type LegisproAction =
  | "register"
  | "confirm"
  | "failure"
  | "retro"
  | "suspend"
  | "cancel";

export interface ActionInput {
  /** Exigido por `ativar`, `desativado`, `suspender` e `cancelar`. */
  confirmacao?: boolean;
  /** `falha`: código curto (ex.: VENDOR_REJECTED). */
  codigo?: string;
  /** `liberar-retro`: pedido de cobrança única pago. */
  serviceOrderId?: string;
}

export interface PlannedTransition {
  status: MonitoringStatus;
  retroStatus?: string;
  legispro: { action: LegisproAction; body: Record<string, unknown> } | null;
  /** Aviso ao cliente na central do LegisPro (sem conteúdo jurídico). */
  notifyClient: "ACTIVATED" | "WAITING_INFO" | null;
}

export class MonitoringTransitionError extends Error {
  status = 409;
  constructor(message: string) {
    super(message);
    this.name = "MonitoringTransitionError";
  }
}

const OPEN = new Set<string>(OPEN_STATUSES);

function need(condition: boolean, message: string): void {
  if (!condition) throw new MonitoringTransitionError(message);
}

/**
 * Decide a transição de uma ação da equipe. Lança se a ação não vale no estado
 * atual ou se falta a confirmação explícita.
 */
export function planAction(
  request: {
    operation: MonitoringOperation;
    status: MonitoringStatus;
    retroKind: string | null;
    retroStatus: string | null;
  },
  action: MonitoringAction,
  input: ActionInput,
  actor: string,
): PlannedTransition {
  const activate = request.operation === "ACTIVATE";
  const open = OPEN.has(request.status);
  const confirmed = input.confirmacao === true;
  switch (action) {
    case "iniciar":
      need(
        request.status === "NEW" || request.status === "WAITING_INFO",
        "Só um pedido novo ou aguardando informações pode entrar em atendimento.",
      );
      return { status: "IN_PROGRESS", legispro: null, notifyClient: null };
    case "pedir-informacoes":
      need(open, "O pedido não está em atendimento.");
      return {
        status: "WAITING_INFO",
        legispro: null,
        notifyClient: "WAITING_INFO",
      };
    case "cadastrado":
      need(activate, "Só pedido de ativação tem cadastro no fornecedor.");
      need(
        open && request.status !== "REGISTERED_AT_VENDOR",
        "O pedido não está aguardando cadastro.",
      );
      return {
        status: "REGISTERED_AT_VENDOR",
        legispro: { action: "register", body: { actor } },
        notifyClient: null,
      };
    case "ativar":
      need(activate, "Pedido de desativação não se ativa.");
      need(
        request.status === "REGISTERED_AT_VENDOR",
        "Registre o cadastro realizado no SIJ antes de ativar.",
      );
      need(confirmed, "Confirme que o cadastro foi efetivado no fornecedor.");
      return {
        status: "ACTIVATED",
        retroStatus:
          request.retroKind === "FREE"
            ? "QUEUED"
            : (request.retroStatus ?? undefined),
        legispro: {
          action: "confirm",
          body: { actor, confirmVendorActive: true },
        },
        notifyClient: "ACTIVATED",
      };
    case "desativado":
      need(!activate, "Só pedido de desativação se confirma como removido.");
      need(open, "O pedido não está em atendimento.");
      need(confirmed, "Confirme que a OAB foi removida no fornecedor.");
      return {
        status: "DEACTIVATED",
        legispro: {
          action: "confirm",
          body: { actor, confirmVendorActive: true },
        },
        notifyClient: null,
      };
    case "falha": {
      need(open, "O pedido não está em atendimento.");
      const code = (input.codigo ?? "").trim().toUpperCase();
      need(/^[A-Z0-9_]{2,60}$/.test(code), "Informe o código da falha.");
      return {
        status: "FAILED",
        legispro: { action: "failure", body: { actor, code } },
        notifyClient: null,
      };
    }
    case "liberar-retro":
      need(
        request.retroKind === "PAID" &&
          request.retroStatus === "AWAITING_PAYMENT",
        "Não há retroativo adicional aguardando pagamento neste pedido.",
      );
      need(!!input.serviceOrderId, "Informe o pagamento confirmado.");
      return {
        status: request.status,
        retroStatus: "RELEASED",
        legispro: {
          action: "retro",
          body: {
            actor,
            paymentConfirmed: true,
            paymentRef: input.serviceOrderId,
          },
        },
        notifyClient: null,
      };
    case "suspender":
      need(
        activate && request.status === "ACTIVATED",
        "Só uma OAB ativa pode ser suspensa.",
      );
      need(confirmed, "Confirme a suspensão.");
      return {
        status: "SUSPENDED",
        legispro: { action: "suspend", body: { actor } },
        notifyClient: null,
      };
    case "cancelar":
      need(
        open ||
          request.status === "ACTIVATED" ||
          request.status === "SUSPENDED",
        "O pedido já está encerrado.",
      );
      need(confirmed, "Confirme o cancelamento.");
      return {
        status: "CANCELLED",
        legispro: { action: "cancel", body: { actor } },
        notifyClient: null,
      };
  }
}

/** Estágio do prazo: NEAR a 4 h do vencimento, LATE depois dele. */
export function slaStageOf(slaDueAt: Date, now: Date): "OK" | "NEAR" | "LATE" {
  const left = slaDueAt.getTime() - now.getTime();
  if (left <= 0) return "LATE";
  if (left <= 4 * 3_600_000) return "NEAR";
  return "OK";
}

/** Backoff da fila de ações ao LegisPro (minutos). */
export const OUTBOX_BACKOFF_MIN = [1, 5, 15, 60, 240];
/** Depois de tantas falhas seguidas, a equipe é avisada. */
export const OUTBOX_ALERT_AFTER = 3;
