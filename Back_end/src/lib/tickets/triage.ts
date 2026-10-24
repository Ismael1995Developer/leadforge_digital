/**
 * Regras puras da triagem de chamado — sem Prisma, sem I/O.
 *
 * Tudo que decide dinheiro mora aqui para poder ser testado sozinho: valor
 * estimado, exposição projetada e a necessidade de aprovação do solicitante.
 * O repositório só orquestra (lock, leitura, gravação); a decisão em si é
 * destas funções.
 */

import type { TicketBillingKind } from "@prisma/client";
import { isProjectCoveredBilling } from "./project-link";

/**
 * Valor estimado em centavos: minutos × (centavos/hora) ÷ 60.
 *
 * A divisão por 60 acontece DEPOIS da multiplicação, de propósito: converter
 * minutos para horas primeiro introduz dízima (90/60 = 1,5 tudo bem, mas
 * 50/60 = 0,8333…) e o erro entra no preço. Multiplicando antes, só o
 * arredondamento final ao centavo acontece.
 *
 * 90 min × R$ 150,00/h → 90 × 15000 / 60 = 22500 = R$ 225,00.
 */
export function estimatedAmountCents(
  estimatedMinutes: number,
  hourlyRateCents: number,
): number {
  return Math.round((estimatedMinutes * hourlyRateCents) / 60);
}

export interface ExposureDecision {
  /** Soma do estimado dos chamados faturáveis abertos, ANTES deste. */
  currentExposureCents: number;
  /** Estimado deste chamado. */
  ticketAmountCents: number;
  /** currentExposure + ticketAmount. */
  projectedExposureCents: number;
  limitCents: number;
  requiresClientApproval: boolean;
}

/**
 * Decide se a execução precisa do aval do solicitante.
 *
 * A comparação é `projetado > limite` — estritamente maior. Exposição
 * projetada IGUAL ao limite ainda cabe: o limite é o teto permitido, não o
 * primeiro valor proibido. Um `>=` aqui pediria aprovação para um chamado
 * que fecha a conta exatamente no que foi combinado.
 *
 * Quando a exposição JÁ está acima do limite, qualquer chamado faturável
 * novo continua exigindo aprovação — consequência natural da soma, sem
 * regra extra.
 */
export function decideExposure(input: {
  currentExposureCents: number;
  ticketAmountCents: number;
  limitCents: number;
}): ExposureDecision {
  const projected = input.currentExposureCents + input.ticketAmountCents;
  return {
    currentExposureCents: input.currentExposureCents,
    ticketAmountCents: input.ticketAmountCents,
    projectedExposureCents: projected,
    limitCents: input.limitCents,
    requiresClientApproval: projected > input.limitCents,
  };
}

export type TriageSlaStatus = "ON_TIME" | "DUE_SOON" | "OVERDUE" | "DONE";

export interface TriageSlaView {
  status: TriageSlaStatus;
  /** Minutos restantes; negativo quando já passou. `null` sem prazo. */
  minutesRemaining: number | null;
  label: string;
}

/** Texto humano de uma duração em minutos ("2h 30min", "45min", "3 dias"). */
function humanDuration(totalMinutes: number): string {
  const minutes = Math.abs(totalMinutes);
  if (minutes < 60) return `${minutes}min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    const rest = minutes % 60;
    return rest === 0 ? `${hours}h` : `${hours}h ${rest}min`;
  }
  return `${Math.floor(hours / 24)} dias`;
}

/**
 * Como o prazo da triagem deve aparecer para quem vai triar. `DUE_SOON`
 * começa nas últimas 4 horas — cedo o bastante para dar tempo de agir, tarde
 * o bastante para não gritar o dia inteiro.
 */
export function triageSlaView(input: {
  dueAt: Date | null;
  triagedAt: Date | null;
  now: Date;
}): TriageSlaView {
  if (input.triagedAt) {
    return {
      status: "DONE",
      minutesRemaining: null,
      label: "Triagem concluída",
    };
  }
  if (!input.dueAt) {
    return {
      status: "ON_TIME",
      minutesRemaining: null,
      label: "Sem prazo definido",
    };
  }

  const minutesRemaining = Math.round(
    (input.dueAt.getTime() - input.now.getTime()) / 60000,
  );
  if (minutesRemaining < 0) {
    return {
      status: "OVERDUE",
      minutesRemaining,
      label: `Atrasado ${humanDuration(minutesRemaining)}`,
    };
  }
  return {
    status: minutesRemaining <= 240 ? "DUE_SOON" : "ON_TIME",
    minutesRemaining,
    label: `Vence em ${humanDuration(minutesRemaining)}`,
  };
}

/** Prazo da triagem a partir da abertura + SLA configurado. */
export function triageDueAt(createdAt: Date, slaHours: number): Date {
  return new Date(createdAt.getTime() + slaHours * 3600_000);
}

// ---------------------------------------------------------------------------
// Presets para o seletor da UI
// ---------------------------------------------------------------------------

export interface MinutePreset {
  minutes: number;
  label: string;
}

/** "120" → "2h"; "90" → "1h30"; "30" → "30min". */
export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes}min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours}h` : `${hours}h${String(rest).padStart(2, "0")}`;
}

/**
 * Transforma a lista crua da configuração no que o seletor exibe. A pessoa
 * que tria nunca deve ver "120,180,240,300" — vê "2h, 3h, 4h, 5h".
 *
 * Ordena, remove duplicados e descarta valor inválido (≤ 0, não inteiro,
 * NaN). Uma configuração ruim degrada o seletor; nunca derruba a tela.
 */
export function toMinutePresets(raw: readonly number[]): MinutePreset[] {
  const valid = raw.filter(
    (n) => Number.isInteger(n) && n > 0 && Number.isFinite(n),
  );
  return [...new Set(valid)]
    .sort((a, b) => a - b)
    .map((minutes) => ({ minutes, label: formatMinutes(minutes) }));
}

export interface ExecutionState {
  triageState:
    | "PENDING_TRIAGE"
    | "READY"
    | "AWAITING_CLIENT_APPROVAL"
    | "APPROVED"
    | "REJECTED"
    | "DEFERRED";
  /** Obrigatório: a resposta do solicitante só trava enquanto há cobrança. */
  billingKind: TicketBillingKind;
  /**
   * ADIAMENTO: a partir de quando o atendimento fica autorizado. Antes disso
   * a execução continua travada — adiar é aprovar para MAIS TARDE, e deixar
   * executar já tornaria a data decorativa.
   */
  deferredUntil?: Date | null;
}

/**
 * A execução está liberada? Única fonte desta resposta — rota, timer e
 * mudança de status consultam esta função, nunca reimplementam a condição.
 *
 * `now` opcional (2C, etapa 2): default `new Date()` preserva o
 * comportamento de todo chamador existente (`tarefas/repository.ts`,
 * `project-link-repository.ts`, nenhum dos dois passa `now`). Explícito só
 * para quem precisa de determinismo — a fila (`queue.ts`), que reavalia esta
 * MESMA condição na leitura (nunca duplica a regra) e não pode depender do
 * relógio real do processo em teste.
 */
export function isExecutionAllowed(
  state: ExecutionState,
  now: Date = new Date(),
): boolean {
  return executionBlockReason(state, now) === null;
}

/**
 * Motivo humano do bloqueio, ou `null` quando a execução está liberada.
 *
 * Aguardar ou ter recusado o aval do solicitante trava a execução por causa
 * da COBRANÇA que ele foi chamado a aprovar. Quando o chamado vira bug
 * coberto por projeto ou garantia, essa cobrança deixa de existir: a
 * resposta dele continua registrada (`triageState` não é reescrito), mas não
 * trava mais nada. Triagem pendente continua travando sempre — sem ela não
 * há estimativa.
 */
export function executionBlockReason(
  state: ExecutionState & { code?: string },
  now: Date = new Date(),
): string | null {
  const ref = state.code ? ` (${state.code})` : "";
  switch (state.triageState) {
    case "PENDING_TRIAGE":
      return `O chamado${ref} ainda não passou pela triagem. Conclua a triagem antes de iniciar a execução.`;
    case "READY":
    case "APPROVED":
      return null;
    case "AWAITING_CLIENT_APPROVAL":
      if (isProjectCoveredBilling(state.billingKind)) return null;
      return `O chamado${ref} aguarda a aprovação do solicitante. A execução fica bloqueada até a resposta.`;
    case "REJECTED":
      if (isProjectCoveredBilling(state.billingKind)) return null;
      return `O solicitante recusou a execução do chamado${ref}.`;
    case "DEFERRED": {
      // Adiar é aprovar para MAIS TARDE. Sem cobrança (bug de projeto ou
      // garantia) o adiamento não trava nada, pela mesma razão dos dois
      // casos acima: o que trava é o dinheiro pendente de aval.
      if (isProjectCoveredBilling(state.billingKind)) return null;
      const quando = state.deferredUntil;
      if (quando && now.getTime() >= quando.getTime()) return null;
      const data = quando
        ? quando.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })
        : "uma data ainda não definida";
      return `O atendimento do chamado${ref} foi adiado para ${data}.`;
    }
  }
}
