/**
 * Entrada na fila DENTRO das transações que liberam o chamado (etapa 4) e
 * reclassificação de SLA por mudança de prioridade (etapa 5) —
 * `docs/tickets-2c-fila-sla.md`, seções 3.1, 3.2, 3.4, 4.2 e 5.
 *
 * Três transações já existentes chamam esta função, cada uma logo depois da
 * sua própria gravação: `triageTicket` e `applyClientDecision`
 * (`./repository.ts`) e `decideTicketProjectLink`
 * (`./project-link-repository.ts`). Ela mora em arquivo próprio para não
 * criar ciclo entre esses dois repositórios.
 *
 * **O que esta função NUNCA faz**, e é o ponto da etapa: não escreve
 * `triageState`, `billingKind`, `billable`, exposição, token nem
 * `requiresClientApproval`. Ela não decide liberação — só REGISTRA o
 * instante em que a liberação, decidida pelas regras financeiras que já
 * existem, passou a valer. Quem decide continua sendo
 * `resolveQueueEntryInstant` (`./queue.ts`, puro, etapa 2), que por sua vez
 * se apoia em `isExecutionAllowed` (`./triage.ts`).
 *
 * **Idempotência e concorrência** (seção 5): a gravação é um
 * `UPDATE … WHERE queueEnteredAt IS NULL`. Duplo clique, replay do link de
 * aprovação, triagem e vínculo concorrentes, reprocessamento manual — no
 * máximo UMA entrada, e é o banco que garante, não a ordem em que as
 * transações chegaram. Nenhum lock novo é criado: a triagem e o vínculo já
 * seguram `ticket-exposure:leadforge:<space>` e a decisão do aprovador já se
 * serializa pelo consumo do token.
 *
 * **Calendário impossível — decisão desta etapa (opção A do planejamento).**
 * `computeSlaStartDueAt` lança `CalendarSearchExhaustedError` quando o
 * calendário não tem dia útil alcançável (feriados/exceções fechando tudo,
 * ou horário mal configurado). Nesse caso a entrada na fila é gravada assim
 * mesmo, com `slaClass`/`slaStartDueAt`/`slaStartTargetMinutes` nulos, e o
 * chamador registra a falha na trilha (`ticket.queue_sla_unavailable`).
 * Motivo: `CLAUDE.md`, "Gravação crítica" — a ação de quem tria, aprova ou
 * vincula sempre se completa; falha em etapa secundária vira pendência
 * registrada, nunca rollback. Isso pesa mais ainda em
 * `applyClientDecision`, que é rota PÚBLICA: travar a decisão do cliente por
 * uma configuração de calendário que ele não controla seria o oposto da
 * regra. Nenhum outro erro é engolido — falha de banco derruba a transação,
 * como deve.
 */

import type { Prisma, Priority } from "@prisma/client";
import { ConflictError } from "@backend/lib/api";
import {
  businessMinutesBetween,
  CalendarSearchExhaustedError,
} from "./business-calendar";
import {
  computeSlaStartDueAt,
  EXCLUDED_QUEUE_STATUSES,
  reclassifySlaDeadline,
  resolveQueueEntryInstant,
  resolveSlaClass,
  type QueueEntryState,
  type SlaClass,
} from "./queue";
import { getTicketCalendar } from "./calendar-repository";
import { getTicketQueueSettings, toSlaTargets } from "./queue-settings";
import { TICKETS_TENANT_ID } from "./scope";

/**
 * O que a função precisa do chamado — exatamente os campos que as três
 * transações já têm em mãos depois da própria gravação (a linha devolvida
 * pelo `update`), para nenhuma delas pagar uma releitura.
 */
export interface QueueEntryTicket extends QueueEntryState {
  id: string;
  tenantId: string;
  status: string;
  deletedAt: Date | null;
  /** Prioridade GRAVADA pela equipe — decide a classe da meta (D1). */
  priority: Priority;
  /** Já entrou antes? Idempotência barata, antes de qualquer I/O. */
  queueEnteredAt: Date | null;
}

export interface QueueEntryOutcome {
  /** `true` só quando ESTA chamada gravou a entrada. */
  entered: boolean;
  enteredAt: Date | null;
  slaClass: SlaClass | null;
  slaStartDueAt: Date | null;
  slaStartTargetMinutes: number | null;
  /**
   * Entrou, mas sem prazo: o calendário não permitiu calcular (ver o
   * cabeçalho). O chamador registra isso na trilha.
   */
  calendarUnavailable: boolean;
}

/** "Nada entrou nesta transação." Exportado porque o vínculo REJEITADO nem
 *  chega a chamar a função (ver `decideTicketProjectLink`) e ainda assim
 *  precisa devolver o mesmo formato de resultado. */
export const NO_QUEUE_ENTRY: QueueEntryOutcome = {
  entered: false,
  enteredAt: null,
  slaClass: null,
  slaStartDueAt: null,
  slaStartTargetMinutes: null,
  calendarUnavailable: false,
};

/**
 * A entrada aconteceu AGORA (não no futuro, adiamento)? Seção 3.7, D14: o
 * aviso `QUEUE_ENTERED` só dispara imediatamente para a entrada IMEDIATA —
 * a entrada adiada (`enteredAt` no futuro) é aviso do CRON (etapa 8, quando
 * a data chega), nunca daqui. As três rotas (triagem, decisão, vínculo)
 * usam esta MESMA checagem antes de chamar `deliverQueueEnteredEmail`
 * (`queue-email.ts`), em vez de cada uma comparar a data à sua moda.
 *
 * Na prática só a decisão do aprovador (`applyClientDecision`, `DEFERRED`)
 * pode produzir uma entrada futura — os outros dois caminhos (`triagedAt`,
 * `clientDecisionAt`, `projectLinkDecisionAt`) são sempre o instante em que
 * a própria ação aconteceu, nunca uma data posterior. A checagem vale para
 * as três rotas mesmo assim: não assume, confere.
 */
export function isImmediateQueueEntry(
  outcome: QueueEntryOutcome,
  now: Date,
): boolean {
  return (
    outcome.entered &&
    outcome.enteredAt !== null &&
    outcome.enteredAt.getTime() <= now.getTime()
  );
}

/**
 * O evento de trilha desta entrada, ou `null` quando não houve entrada —
 * as três rotas passam o resultado por aqui e chamam `logTicketEvent`, em
 * vez de montarem a mesma mensagem cada uma do seu jeito.
 *
 * Fica aqui (dado puro, sem I/O) e não em `repository.ts` justamente para
 * não criar o ciclo que este arquivo existe para evitar: quem grava a
 * trilha continua sendo a rota, DEPOIS do commit, best-effort.
 *
 * Sem PII: código do chamado e instantes, nada de nome, e-mail ou valor.
 */
export function queueEntryTrailEvent(
  outcome: QueueEntryOutcome,
  ticket: { code: string },
): {
  type: "ticket.queue_entered" | "ticket.queue_sla_unavailable";
  message: string;
  metadata: {
    code: string;
    queueEnteredAt: string | null;
    slaClass: SlaClass | null;
    slaStartDueAt: string | null;
    slaStartTargetMinutes: number | null;
  };
} | null {
  if (!outcome.entered) return null;
  const metadata = {
    code: ticket.code,
    queueEnteredAt: outcome.enteredAt?.toISOString() ?? null,
    slaClass: outcome.slaClass,
    slaStartDueAt: outcome.slaStartDueAt?.toISOString() ?? null,
    slaStartTargetMinutes: outcome.slaStartTargetMinutes,
  };
  if (outcome.calendarUnavailable) {
    return {
      type: "ticket.queue_sla_unavailable",
      message: `Chamado ${ticket.code} entrou na fila SEM prazo de início: o horário de funcionamento da empresa não tem dia útil alcançável. Corrija o calendário em Configurações — chamados que entrarem antes disso ficam sem SLA.`,
      metadata,
    };
  }
  return {
    type: "ticket.queue_entered",
    message: `Chamado ${ticket.code} entrou na fila (classe ${outcome.slaClass === "URGENT" ? "urgente" : "padrão"}).`,
    metadata,
  };
}

/** Prazo congelado + meta em minutos úteis, ou nulos quando o calendário do
 *  momento não permite calcular (opção A — ver cabeçalho). */
async function freezeSlaDeadline(
  tx: Prisma.TransactionClient,
  enteredAt: Date,
  priority: Priority,
): Promise<{
  slaClass: SlaClass | null;
  slaStartDueAt: Date | null;
  slaStartTargetMinutes: number | null;
  calendarUnavailable: boolean;
}> {
  // Calendário e metas lidos na MESMA transação da gravação: prazo e
  // snapshot contam a mesma história, e ninguém consegue trocar a
  // configuração no meio da decisão.
  const { window, exceptions } = await getTicketCalendar(tx);
  const settings = await getTicketQueueSettings(tx);
  const slaClass = resolveSlaClass(priority);

  try {
    const slaStartDueAt = computeSlaStartDueAt(
      enteredAt,
      slaClass,
      window,
      exceptions,
      toSlaTargets(settings),
    );
    return {
      slaClass,
      slaStartDueAt,
      // Medida de EXIBIÇÃO (limiar de risco e "tempo restante"), congelada
      // junto para o limiar não mudar quando alguém editar o calendário.
      // `businessMinutesBetween` nunca lança — não é o prazo.
      slaStartTargetMinutes: businessMinutesBetween(
        enteredAt,
        slaStartDueAt,
        window,
        exceptions,
      ),
      calendarUnavailable: false,
    };
  } catch (error) {
    if (!(error instanceof CalendarSearchExhaustedError)) throw error;
    // CORREÇÃO (ajuste entre etapas 4 e 5, 2026-09-22): `slaClass` é
    // PRESERVADO mesmo sem prazo calculável — é função pura da prioridade
    // (`resolveSlaClass`, já calculada acima), nunca do calendário. A
    // etapa 4 original nulava os dois juntos; a etapa 5 (reclassificação)
    // já preservava `slaClass` nesse mesmo cenário, e o relato da entrega
    // da etapa 5 apontou a assimetria. Alinhado aqui para as duas
    // situações se comportarem igual.
    //
    // `slaStartDueAt` continua nulo — não inventa vencimento — e o relógio
    // continua caindo em `NO_SLA`: `resolveQueueClockState` (`queue.ts`)
    // decide isso por `!input.slaStartDueAt`, nunca por `slaClass`, então
    // esta mudança não move o estado visual (conferido em
    // `queue-entry.integration.test.ts`).
    return {
      slaClass,
      slaStartDueAt: null,
      slaStartTargetMinutes: null,
      calendarUnavailable: true,
    };
  }
}

/**
 * Grava `queueEnteredAt` (e o prazo congelado) se — e só se — o chamado
 * acabou de se tornar elegível e ainda não tinha entrado.
 *
 * Não recebe `now` de propósito: a entrada é função do que já foi DECIDIDO
 * (triagem, aprovação, vínculo), nunca de quando alguém pergunta. Um chamado
 * adiado entra com a data do adiamento, que pode estar no FUTURO — é a
 * leitura da fila (etapa 6) que compara esse instante com o agora, e o cron
 * (etapa 8) que avisa quando a data chega.
 */
export async function enterQueueIfEligible(
  tx: Prisma.TransactionClient,
  ticket: QueueEntryTicket,
): Promise<QueueEntryOutcome> {
  // Idempotência barata: já entrou, nada a fazer e nenhuma leitura de
  // calendário paga. O prazo congelado é o da PRIMEIRA entrada e não se
  // reescreve aqui — reclassificação por prioridade é a etapa 5.
  if (ticket.queueEnteredAt) return NO_QUEUE_ENTRY;

  // Condições 1 e 2 da seção 3.1 (tenant, soft delete, status encerrado).
  // A condição 3 (execução liberada) e o instante em si estão em
  // `resolveQueueEntryInstant`; a condição 5 (`Task.startedAt`) é de
  // MEMBERSHIP na leitura, não de gravação — e a trava de execução já
  // impede iniciar uma Task antes da liberação.
  if (ticket.tenantId !== TICKETS_TENANT_ID) return NO_QUEUE_ENTRY;
  if (ticket.deletedAt) return NO_QUEUE_ENTRY;
  if (EXCLUDED_QUEUE_STATUSES.has(ticket.status)) return NO_QUEUE_ENTRY;

  const enteredAt = resolveQueueEntryInstant(ticket);
  if (!enteredAt) return NO_QUEUE_ENTRY;

  const frozen = await freezeSlaDeadline(tx, enteredAt, ticket.priority);

  // A trava de verdade contra concorrência: `queueEnteredAt: null` no WHERE.
  // Quem chegar depois encontra `count === 0` e não sobrescreve nada — nem o
  // instante, nem o prazo já prometido.
  const { count } = await tx.ticket.updateMany({
    where: {
      id: ticket.id,
      tenantId: TICKETS_TENANT_ID,
      deletedAt: null,
      queueEnteredAt: null,
    },
    data: {
      queueEnteredAt: enteredAt,
      slaClass: frozen.slaClass,
      slaStartDueAt: frozen.slaStartDueAt,
      slaStartTargetMinutes: frozen.slaStartTargetMinutes,
    },
  });
  if (count === 0) return NO_QUEUE_ENTRY;

  return { entered: true, enteredAt, ...frozen };
}

// ---------------------------------------------------------------------------
// Reclassificação por mudança de prioridade — 2C, etapa 5
// (`docs/tickets-2c-fila-sla.md`, seções 3.2, 3.4 e 3.8; D9, D10).
// ---------------------------------------------------------------------------

/** O que a reclassificação precisa do chamado — o estado ANTES da mudança. */
export interface QueueReclassifyTicket {
  /** Prioridade ATUAL (antes desta troca) — só usada quando `slaClass`
   *  gravado é nulo, para saber qual era a classe "de facto". */
  priority: Priority;
  queueEnteredAt: Date | null;
  slaClass: SlaClass | null;
  slaStartDueAt: Date | null;
  slaStartTargetMinutes: number | null;
}

export interface QueueReclassifyOutcome {
  /**
   * `false`: nenhum campo de SLA muda — o chamado ainda não entrou na fila
   * (seção 3.2: "mudar a prioridade... não altera o instante de entrada",
   * e sem entrada não há SLA) ou a classe/prazo continuam exatamente os
   * mesmos (ex.: HIGH → LOW, as duas STANDARD). O chamador só grava
   * `priority` nesse caso.
   */
  slaFieldsChanged: boolean;
  slaClass: SlaClass | null;
  slaStartDueAt: Date | null;
  slaStartTargetMinutes: number | null;
  /**
   * `true` só na situação 3 (sem prazo prévio, calendário ainda
   * indisponível — opção A, nunca bloqueia). A situação 2 (COM prazo
   * prévio) nunca chega a devolver este outcome quando o calendário falha:
   * a função REJEITA (`ConflictError`) antes de devolver qualquer coisa —
   * ver a docstring de `reclassifyQueueEntry`.
   */
  calendarUnavailable: boolean;
}

/**
 * Reclassifica o SLA de início depois de uma mudança de prioridade
 * (D9: só admin, com motivo — verificado pela ROTA, não aqui).
 *
 * **Nunca toca `queueEnteredAt`.** A entrada na fila é congelada uma única
 * vez (etapa 4); reclassificar prioridade reordena e pode mover o PRAZO,
 * nunca o instante em que o chamado entrou (seção 3.2).
 *
 * **Três situações**, na ordem em que a função as trata:
 *
 * 1. **Ainda fora da fila** (`queueEnteredAt` nulo) — mudar a prioridade
 *    agora não tem efeito de SLA nenhum: quando o chamado entrar de fato
 *    (`enterQueueIfEligible`), a classe é calculada a partir da prioridade
 *    JÁ atualizada (lida fresca naquele momento) — nada a fazer aqui além
 *    de deixar `priority` mudar.
 * 2. **Já tem prazo congelado** (`slaStartDueAt` não nulo) — reusa
 *    `reclassifySlaDeadline` (`./queue.ts`, etapa 2, pura e já testada) tal
 *    como está: para urgente, `min(prazo atual, agora + meta urgente)`;
 *    saindo de urgente, MANTÉM (D10). Essa função só toca o calendário
 *    quando a classe vira URGENT (`becameUrgent`) — é o único ponto em que
 *    `CalendarSearchExhaustedError` pode escapar dela. **Se escapar, esta
 *    função REJEITA a reclassificação inteira** (`ConflictError`) — ver o
 *    próximo parágrafo. Não é "opção A" (que nunca bloqueia): aqui HÁ um
 *    prazo já prometido para perder, e a política aprovada é não arriscar
 *    uma combinação classe-nova/prazo-antigo mais frouxa que o esperado.
 * 3. **Entrou na fila mas nunca teve prazo válido** (calendário
 *    indisponível na entrada, etapa 4 opção A) — tenta congelar um prazo
 *    AGORA, ancorado na ENTRADA ORIGINAL (nunca em `now`: o prazo é sempre
 *    entrada + meta, seção 3.4) — uma segunda chance, com o calendário
 *    atual, de dar ao chamado o SLA que faltou. Continua "opção A" aqui:
 *    sem prazo NENHUM para perder, não há razão para travar a mudança de
 *    prioridade — `priority` e `slaClass` mudam, `slaStartDueAt` continua
 *    nulo (`NO_SLA`).
 *
 * **Calendário impossível — duas políticas diferentes, cada uma pelo que
 * está em jogo.** Caso 3 nunca bloqueia (opção A: nada a perder, mantém
 * `NO_SLA`, `slaClass` atualizado). Caso 2 REJEITA a operação inteira
 * (política aprovada em 2026-09-22, ajuste ao item 3 da auditoria de
 * etapas 4/5): `priority`, `slaClass`, `slaStartDueAt`, a meta em minutos e
 * `queueEnteredAt` ficam INTOCADOS, nenhuma trilha é gravada, e o
 * `ConflictError` sobe para fora da transação — o rollback do Postgres
 * garante que nem `status`/notas/assunto do MESMO `PATCH` sejam gravados,
 * mesmo que estivessem no mesmo corpo. Detalhe no comentário do catch,
 * abaixo.
 */
export async function reclassifyQueueEntry(
  tx: Prisma.TransactionClient,
  ticket: QueueReclassifyTicket,
  newPriority: Priority,
  now: Date,
): Promise<QueueReclassifyOutcome> {
  const KEEP: QueueReclassifyOutcome = {
    slaFieldsChanged: false,
    slaClass: ticket.slaClass,
    slaStartDueAt: ticket.slaStartDueAt,
    slaStartTargetMinutes: ticket.slaStartTargetMinutes,
    calendarUnavailable: false,
  };

  // Situação 1 — fora da fila: sem efeito de SLA (seção 3.2).
  if (!ticket.queueEnteredAt) return KEEP;

  const newClass = resolveSlaClass(newPriority);
  // Classe "de facto" mesmo quando `slaClass` gravado é nulo (situação 3):
  // deriva da prioridade ANTERIOR, para o "mudou?" abaixo ser honesto.
  const previousClass = ticket.slaClass ?? resolveSlaClass(ticket.priority);

  // Calendário e metas lidos na MESMA transação da reclassificação — mesmo
  // princípio da entrada (etapa 4): a decisão e o snapshot contam a mesma
  // história.
  const { window, exceptions } = await getTicketCalendar(tx);
  const settings = await getTicketQueueSettings(tx);
  const targets = toSlaTargets(settings);

  // Situação 2 — já tem prazo congelado.
  if (ticket.slaStartDueAt) {
    try {
      const result = reclassifySlaDeadline({
        previousClass,
        newPriority,
        currentDueAt: ticket.slaStartDueAt,
        now,
        window,
        exceptions,
        targets,
      });
      const dueChanged =
        result.slaStartDueAt.getTime() !== ticket.slaStartDueAt.getTime();
      if (!dueChanged && result.slaClass === previousClass) return KEEP;
      return {
        slaFieldsChanged: true,
        slaClass: result.slaClass,
        slaStartDueAt: result.slaStartDueAt,
        // O prazo não mudou (só a classe, ex.: saindo de urgente, D10) → a
        // meta em minutos também não muda. Recalcular só quando a data
        // realmente se move.
        slaStartTargetMinutes: dueChanged
          ? businessMinutesBetween(
              ticket.queueEnteredAt,
              result.slaStartDueAt,
              window,
              exceptions,
            )
          : ticket.slaStartTargetMinutes,
        calendarUnavailable: false,
      };
    } catch (error) {
      if (!(error instanceof CalendarSearchExhaustedError)) throw error;
      // POLÍTICA APROVADA (2026-09-22, ajuste ao item 3 da auditoria
      // etapas 4/5 — ver `docs/tickets-2c-fila-sla.md`). `reclassifySlaDeadline`
      // só chama o calendário para "indo para urgente" (`becameUrgent`) —
      // logo este catch só é alcançado nesse caso: SLA VÁLIDO existente,
      // reclassificação para URGENT sem conseguir calcular o novo prazo.
      //
      // A combinação "classe nova + prazo antigo" (o que a função fazia até
      // aqui) prometia D+1 com uma data ainda D+3 — o relógio de risco
      // (`computeSlaRiskRatio`/`resolveQueueClockState`, que só leem
      // `slaStartDueAt`, nunca `slaClass`) ficaria mais FROUXO exatamente
      // quando o chamado é declarado urgente. Decisão: REJEITAR a operação
      // inteira, erro controlado — nunca gravar essa combinação. Quem
      // chama (`updateTicket`) ainda não escreveu nada nesta transação
      // (a leitura de "existing" já aconteceu, o `tx.ticket.update` ainda
      // não) — o throw propaga, a transação inteira (incluindo `priority`,
      // `status`, notas e assunto do MESMO PATCH) roda de volta (rollback);
      // nenhuma trilha é gravada, porque a rota só grava depois de
      // `updateTicket` RESOLVER, nunca REJEITAR. `queueEnteredAt` nunca é
      // tocado por esta função de qualquer forma (ver cabeçalho).
      //
      // Situação diferente da 3 (linhas abaixo): lá NÃO há prazo válido
      // para perder — não faz sentido travar a prioridade por uma
      // meta que nunca existiu. Aqui, SIM: há uma promessa já feita
      // (`ticket.slaStartDueAt`) que rejeitar preserva intacta.
      throw new ConflictError(
        "Não foi possível reclassificar para urgente: o calendário de funcionamento da empresa não tem dia útil alcançável para calcular o novo prazo. A prioridade e o SLA deste chamado NÃO foram alterados — corrija o horário de funcionamento ou as exceções de calendário em Configurações e tente novamente.",
      );
    }
  }

  // Situação 3 — entrou na fila, nunca teve prazo válido. Tenta congelar
  // agora, ancorado na ENTRADA ORIGINAL (nunca em `now`).
  try {
    const slaStartDueAt = computeSlaStartDueAt(
      ticket.queueEnteredAt,
      newClass,
      window,
      exceptions,
      targets,
    );
    return {
      slaFieldsChanged: true,
      slaClass: newClass,
      slaStartDueAt,
      slaStartTargetMinutes: businessMinutesBetween(
        ticket.queueEnteredAt,
        slaStartDueAt,
        window,
        exceptions,
      ),
      calendarUnavailable: false,
    };
  } catch (error) {
    if (!(error instanceof CalendarSearchExhaustedError)) throw error;
    // Ainda sem calendário utilizável: continua sem prazo. Se a classe nem
    // mudou, não há nada de novo a gravar nem a registrar de novo (o evento
    // de entrada já cobriu isso, etapa 4).
    if (newClass === previousClass) return KEEP;
    return {
      slaFieldsChanged: true,
      slaClass: newClass,
      slaStartDueAt: null,
      slaStartTargetMinutes: null,
      calendarUnavailable: true,
    };
  }
}
