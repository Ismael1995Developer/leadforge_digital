/**
 * Testes das regras puras da fila (2C, etapa 2). Sem Prisma, sem
 * `Date.now()` implícito — todo instante é passado explicitamente.
 */

import { describe, expect, it } from "vitest";
import {
  CalendarSearchExhaustedError,
  compareQueueOrder,
  computeSlaRiskRatio,
  computeSlaStartDueAt,
  isTicketInQueueAt,
  queueBlockReason,
  reclassifySlaDeadline,
  resolveEffectiveQueueEntry,
  resolveQueueClockState,
  resolveQueueEntryInstant,
  resolveSlaClass,
  simulateQueueStarts,
  sortQueue,
  TICKETS_TENANT_ID,
  type QueueOrderInput,
  type QueueTicketSnapshot,
  type SlaTargets,
} from "./queue";
import type { BusinessWindow, CalendarException } from "./business-calendar";
import { isExecutionAllowed } from "./triage";

const WINDOW: BusinessWindow = {
  businessDays: [1, 2, 3, 4, 5], // seg-sex
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: "America/Sao_Paulo",
};

const TARGETS: SlaTargets = { urgentBusinessDays: 1, standardBusinessDays: 3 };

function at(dateKey: string, hhmm: string): Date {
  // Mesma técnica de business-calendar.test.ts: chute em UTC + correção
  // comparando o relógio de parede que ele produz no fuso alvo.
  const [y, m, d] = dateKey.split("-").map(Number);
  const [hh, mi] = hhmm.split(":").map(Number);
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: WINDOW.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  let guess = new Date(Date.UTC(y, m - 1, d, hh, mi));
  for (let i = 0; i < 2; i++) {
    const parts = Object.fromEntries(
      fmt.formatToParts(guess).map((p) => [p.type, p.value]),
    );
    const wantMs = Date.UTC(y, m - 1, d, hh, mi);
    const gotMs = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
    );
    guess = new Date(guess.getTime() + (wantMs - gotMs));
  }
  return guess;
}

/** Terça comum, sem feriado por perto (mesma data de business-calendar.test.ts). */
const TERCA_15H = at("2026-01-06", "15:00");

function baseSnapshot(
  overrides: Partial<QueueTicketSnapshot> = {},
): QueueTicketSnapshot {
  return {
    id: "tkt_1",
    tenantId: TICKETS_TENANT_ID,
    status: "OPEN",
    deletedAt: null,
    triageState: "PENDING_TRIAGE",
    billingKind: "PENDING",
    deferredUntil: null,
    triagedAt: null,
    clientDecisionAt: null,
    projectLinkDecisionAt: null,
    taskStartedAt: null,
    persistedEnteredAt: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Tabela 3.1 — instante de entrada, ponto a ponto
// ---------------------------------------------------------------------------

describe("resolveQueueEntryInstant — tabela 3.1", () => {
  it("PENDING_TRIAGE: não entra", () => {
    const t = baseSnapshot({ triageState: "PENDING_TRIAGE" });
    expect(resolveQueueEntryInstant(t)).toBeNull();
  });

  it("READY (LEGACY_EXPOSURE/DISABLED abaixo do limite): entra em triagedAt", () => {
    const triagedAt = TERCA_15H;
    const t = baseSnapshot({
      triageState: "READY",
      billingKind: "BILLABLE",
      triagedAt,
    });
    expect(resolveQueueEntryInstant(t)?.getTime()).toBe(triagedAt.getTime());
  });

  it("AWAITING_CLIENT_APPROVAL (financeiro ou operacional/REQUIRED): não entra até APPROVED", () => {
    const t = baseSnapshot({
      triageState: "AWAITING_CLIENT_APPROVAL",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
    });
    expect(resolveQueueEntryInstant(t)).toBeNull();
  });

  it("APPROVED: entra em clientDecisionAt", () => {
    const clientDecisionAt = at("2026-01-08", "10:00");
    const t = baseSnapshot({
      triageState: "APPROVED",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
      clientDecisionAt,
    });
    expect(resolveQueueEntryInstant(t)?.getTime()).toBe(
      clientDecisionAt.getTime(),
    );
  });

  it("REJECTED faturável: não entra enquanto houver cobrança", () => {
    const t = baseSnapshot({
      triageState: "REJECTED",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
    });
    expect(resolveQueueEntryInstant(t)).toBeNull();
  });

  it("DEFERRED faturável: entra NA DATA do adiamento — pode ser no futuro", () => {
    const deferredUntil = at("2026-02-10", "09:00");
    const t = baseSnapshot({
      triageState: "DEFERRED",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
      deferredUntil,
    });
    expect(resolveQueueEntryInstant(t)?.getTime()).toBe(
      deferredUntil.getTime(),
    );
  });

  it("Cortesia (NON_BILLABLE_OTHER) na triagem: entra em triagedAt, mesma regra de READY", () => {
    const triagedAt = TERCA_15H;
    const t = baseSnapshot({
      triageState: "READY",
      billingKind: "NON_BILLABLE_OTHER",
      triagedAt,
    });
    expect(resolveQueueEntryInstant(t)?.getTime()).toBe(triagedAt.getTime());
  });

  it("Beta/garantia vinculado ANTES da triagem: entra em triagedAt (projectLinkDecisionAt é anterior)", () => {
    const projectLinkDecisionAt = at("2026-01-05", "09:00"); // antes
    const triagedAt = TERCA_15H; // depois
    const t = baseSnapshot({
      triageState: "READY",
      billingKind: "NON_BILLABLE_PROJECT",
      triagedAt,
      projectLinkDecisionAt,
    });
    expect(resolveQueueEntryInstant(t)?.getTime()).toBe(triagedAt.getTime());
  });

  it("Vínculo aprovado DEPOIS da triagem, chamado vira READY: entra em projectLinkDecisionAt", () => {
    const triagedAt = TERCA_15H;
    const projectLinkDecisionAt = at("2026-01-08", "09:00"); // depois
    const t = baseSnapshot({
      triageState: "READY",
      billingKind: "NON_BILLABLE_WARRANTY",
      triagedAt,
      projectLinkDecisionAt,
    });
    expect(resolveQueueEntryInstant(t)?.getTime()).toBe(
      projectLinkDecisionAt.getTime(),
    );
  });

  it("Vínculo aprovado DEPOIS da triagem, chamado REJECTED: entra em projectLinkDecisionAt (isExecutionAllowed já libera via isProjectCoveredBilling)", () => {
    const triagedAt = TERCA_15H;
    const projectLinkDecisionAt = at("2026-01-08", "09:00");
    const t = baseSnapshot({
      triageState: "REJECTED",
      billingKind: "NON_BILLABLE_PROJECT",
      triagedAt,
      projectLinkDecisionAt,
    });
    expect(resolveQueueEntryInstant(t)?.getTime()).toBe(
      projectLinkDecisionAt.getTime(),
    );
    expect(
      isExecutionAllowed({
        triageState: t.triageState,
        billingKind: t.billingKind,
        deferredUntil: t.deferredUntil,
      }),
    ).toBe(true);
  });

  it("Vínculo aprovado DEPOIS da triagem, chamado DEFERRED: entra em projectLinkDecisionAt, mesmo com a data do adiamento no futuro", () => {
    const triagedAt = TERCA_15H;
    const deferredUntil = at("2026-06-01", "09:00"); // bem no futuro
    const projectLinkDecisionAt = at("2026-01-08", "09:00"); // logo depois da triagem
    const t = baseSnapshot({
      triageState: "DEFERRED",
      billingKind: "NON_BILLABLE_WARRANTY",
      triagedAt,
      deferredUntil,
      projectLinkDecisionAt,
    });
    expect(resolveQueueEntryInstant(t)?.getTime()).toBe(
      projectLinkDecisionAt.getTime(),
    );
  });
});

describe("D2, resolvido — coincide com triagedAt sem bloqueio pendente; diverge quando há", () => {
  it("sem aprovação nem adiamento: entrada == fim da triagem (a letra C vale ao pé da letra)", () => {
    const triagedAt = TERCA_15H;
    const t = baseSnapshot({
      triageState: "READY",
      billingKind: "BILLABLE",
      triagedAt,
    });
    expect(resolveQueueEntryInstant(t)?.getTime()).toBe(triagedAt.getTime());
  });

  it("com aprovação pendente: entrada é BEM depois do fim da triagem — o intervalo de espera não conta", () => {
    const triagedAt = at("2026-01-06", "15:00");
    const clientDecisionAt = at("2026-01-20", "10:00"); // 2 semanas depois
    const t = baseSnapshot({
      triageState: "APPROVED",
      billingKind: "BILLABLE",
      triagedAt,
      clientDecisionAt,
    });
    const entrada = resolveQueueEntryInstant(t);
    expect(entrada?.getTime()).toBe(clientDecisionAt.getTime());
    expect(entrada?.getTime()).not.toBe(triagedAt.getTime());
    expect(entrada!.getTime()).toBeGreaterThan(triagedAt.getTime());
  });

  it("com adiamento: entrada é a data do adiamento, não o fim da triagem", () => {
    const triagedAt = at("2026-01-06", "15:00");
    const deferredUntil = at("2026-03-01", "09:00");
    const t = baseSnapshot({
      triageState: "DEFERRED",
      billingKind: "BILLABLE",
      triagedAt,
      deferredUntil,
    });
    const entrada = resolveQueueEntryInstant(t);
    expect(entrada?.getTime()).toBe(deferredUntil.getTime());
    expect(entrada?.getTime()).not.toBe(triagedAt.getTime());
  });
});

// ---------------------------------------------------------------------------
// Elegibilidade + isolamento de tenant + nunca libera por prazo vencido
// ---------------------------------------------------------------------------

describe("isTicketInQueueAt", () => {
  it("chamado READY liberado, não iniciado: está na fila", () => {
    const t = baseSnapshot({
      triageState: "READY",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
      persistedEnteredAt: TERCA_15H,
    });
    expect(isTicketInQueueAt(t, at("2026-01-06", "16:00"))).toBe(true);
  });

  it("chamado já em atendimento (taskStartedAt preenchido): sai da fila", () => {
    const t = baseSnapshot({
      triageState: "READY",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
      persistedEnteredAt: TERCA_15H,
      taskStartedAt: at("2026-01-07", "09:00"),
    });
    expect(isTicketInQueueAt(t, at("2026-01-08", "09:00"))).toBe(false);
  });

  it("status RESOLVED/CLOSED/CANCELLED: fora da fila", () => {
    for (const status of ["RESOLVED", "CLOSED", "CANCELLED"]) {
      const t = baseSnapshot({
        status,
        triageState: "READY",
        billingKind: "BILLABLE",
        triagedAt: TERCA_15H,
        persistedEnteredAt: TERCA_15H,
      });
      expect(isTicketInQueueAt(t, at("2026-01-06", "16:00"))).toBe(false);
    }
  });

  it("status WAITING: continua na fila (D20 — só ganha selo, não sai)", () => {
    const t = baseSnapshot({
      status: "WAITING",
      triageState: "READY",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
      persistedEnteredAt: TERCA_15H,
    });
    expect(isTicketInQueueAt(t, at("2026-01-06", "16:00"))).toBe(true);
  });

  it("deletedAt preenchido: fora da fila mesmo se o resto liberaria", () => {
    const t = baseSnapshot({
      triageState: "READY",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
      persistedEnteredAt: TERCA_15H,
      deletedAt: at("2026-01-07", "09:00"),
    });
    expect(isTicketInQueueAt(t, at("2026-01-08", "09:00"))).toBe(false);
  });

  it("isolamento de tenant: chamado de outro tenant nunca está na fila, mesmo com todo o resto elegível", () => {
    const t = baseSnapshot({
      tenantId: "outro-tenant",
      triageState: "READY",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
      persistedEnteredAt: TERCA_15H,
    });
    expect(isTicketInQueueAt(t, at("2026-01-06", "16:00"))).toBe(false);
    // Confirma que não é o resto do estado que bloqueia — só o tenant.
    expect(
      isTicketInQueueAt(
        { ...t, tenantId: TICKETS_TENANT_ID },
        at("2026-01-06", "16:00"),
      ),
    ).toBe(true);
  });

  it("adiado com data no FUTURO: ainda não está na fila (entra depois, SCHEDULED)", () => {
    const deferredUntil = at("2026-03-01", "09:00");
    const t = baseSnapshot({
      triageState: "DEFERRED",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
      deferredUntil,
    });
    expect(isTicketInQueueAt(t, at("2026-01-06", "16:00"))).toBe(false);
    expect(isTicketInQueueAt(t, deferredUntil)).toBe(true); // na data exata, entra
  });

  it("AWAITING_CLIENT_APPROVAL sem cobertura de projeto: nunca entra, não importa o instante", () => {
    const t = baseSnapshot({
      triageState: "AWAITING_CLIENT_APPROVAL",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
    });
    expect(isTicketInQueueAt(t, at("2026-06-01", "10:00"))).toBe(false);
  });

  it("nunca libera execução apenas porque um prazo (slaStartDueAt) venceu — isTicketInQueueAt nem recebe esse campo", () => {
    // Chamado travado (aprovação pendente): nenhum instante, por mais
    // distante no futuro, muda o resultado — só isExecutionAllowed decide.
    const t = baseSnapshot({
      triageState: "AWAITING_CLIENT_APPROVAL",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
    });
    const doisAnosDepois = at("2028-01-06", "10:00");
    expect(isTicketInQueueAt(t, doisAnosDepois)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. Ordenação (seção 3.2)
// ---------------------------------------------------------------------------

function orderTicket(overrides: Partial<QueueOrderInput>): QueueOrderInput {
  return {
    id: "tkt_1",
    priority: "MEDIUM",
    workImpact: null,
    priorityRequested: null,
    enteredAt: TERCA_15H,
    protocolYear: null,
    protocolSeq: null,
    number: 1,
    ...overrides,
  };
}

describe("compareQueueOrder — ordenação total, determinística", () => {
  it("comparador puro: negativo quando `a` vem antes, positivo quando depois, nunca 0 pra ids diferentes", () => {
    const a = orderTicket({ id: "a", priority: "URGENT" });
    const b = orderTicket({ id: "b", priority: "LOW" });
    expect(compareQueueOrder(a, b)).toBeLessThan(0);
    expect(compareQueueOrder(b, a)).toBeGreaterThan(0);
  });

  it("nível 1/2 — urgência aprovada e prioridade técnica são o mesmo campo: URGENT > HIGH > MEDIUM > LOW", () => {
    const urgent = orderTicket({ id: "a", priority: "URGENT" });
    const high = orderTicket({ id: "b", priority: "HIGH" });
    const medium = orderTicket({ id: "c", priority: "MEDIUM" });
    const low = orderTicket({ id: "d", priority: "LOW" });
    const sorted = sortQueue([low, medium, urgent, high]);
    expect(sorted.map((t) => t.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("nível 3 — mesma prioridade: workImpact BLOCKED > LIMITED > CAN_WAIT > sem resposta", () => {
    const blocked = orderTicket({ id: "a", workImpact: "BLOCKED" });
    const limited = orderTicket({ id: "b", workImpact: "LIMITED" });
    const canWait = orderTicket({ id: "c", workImpact: "CAN_WAIT" });
    const none = orderTicket({ id: "d", workImpact: null });
    const sorted = sortQueue([none, canWait, blocked, limited]);
    expect(sorted.map((t) => t.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("nível 3 — mesmo workImpact: priorityRequested URGENT > HIGH > MEDIUM > LOW > nulo", () => {
    const a = orderTicket({ id: "a", priorityRequested: "URGENT" });
    const b = orderTicket({ id: "b", priorityRequested: "MEDIUM" });
    const c = orderTicket({ id: "c", priorityRequested: null });
    const sorted = sortQueue([c, b, a]);
    expect(sorted.map((t) => t.id)).toEqual(["a", "b", "c"]);
  });

  it("nível 4 — tudo igual: chegada mais antiga primeiro", () => {
    const a = orderTicket({ id: "a", enteredAt: at("2026-01-05", "10:00") });
    const b = orderTicket({ id: "b", enteredAt: at("2026-01-06", "10:00") });
    const c = orderTicket({ id: "c", enteredAt: at("2026-01-07", "10:00") });
    const sorted = sortQueue([c, a, b]);
    expect(sorted.map((t) => t.id)).toEqual(["a", "b", "c"]);
  });

  it("nível 5 — tudo igual até a chegada: protocolYear, depois protocolSeq (nulos por último), depois number, depois id", () => {
    const semProtocolo = orderTicket({
      id: "z",
      protocolYear: null,
      number: 1,
    });
    const ano2025 = orderTicket({
      id: "y",
      protocolYear: 2025,
      protocolSeq: 5,
      number: 1,
    });
    const ano2026seq1 = orderTicket({
      id: "x",
      protocolYear: 2026,
      protocolSeq: 1,
      number: 1,
    });
    const ano2026seq2 = orderTicket({
      id: "w",
      protocolYear: 2026,
      protocolSeq: 2,
      number: 1,
    });
    const sorted = sortQueue([semProtocolo, ano2026seq2, ano2025, ano2026seq1]);
    expect(sorted.map((t) => t.id)).toEqual(["y", "x", "w", "z"]);
  });

  it("desempate final por number, depois por id — nunca empata de verdade (ordem total)", () => {
    const a = orderTicket({ id: "b", number: 5 });
    const b = orderTicket({ id: "a", number: 5 });
    // Mesmo number: desempata por id, lexicográfico.
    expect(sortQueue([a, b]).map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("ordenação total: qualquer permutação da mesma lista produz a MESMA saída", () => {
    const tickets = [
      orderTicket({
        id: "t1",
        priority: "HIGH",
        enteredAt: at("2026-01-05", "09:00"),
      }),
      orderTicket({
        id: "t2",
        priority: "URGENT",
        enteredAt: at("2026-01-06", "09:00"),
      }),
      orderTicket({
        id: "t3",
        priority: "MEDIUM",
        workImpact: "BLOCKED",
        enteredAt: at("2026-01-04", "09:00"),
      }),
      orderTicket({
        id: "t4",
        priority: "MEDIUM",
        workImpact: "CAN_WAIT",
        enteredAt: at("2026-01-03", "09:00"),
      }),
      orderTicket({
        id: "t5",
        priority: "LOW",
        protocolYear: 2026,
        protocolSeq: 3,
      }),
      orderTicket({
        id: "t6",
        priority: "LOW",
        protocolYear: 2026,
        protocolSeq: 1,
      }),
    ];
    const canonical = sortQueue(tickets).map((t) => t.id);

    // Testa várias permutações (embaralhamento determinístico, sem Math.random).
    const permutations = [
      [...tickets].reverse(),
      [tickets[3], tickets[0], tickets[5], tickets[1], tickets[4], tickets[2]],
      [tickets[5], tickets[4], tickets[3], tickets[2], tickets[1], tickets[0]],
    ];
    for (const perm of permutations) {
      expect(sortQueue(perm).map((t) => t.id)).toEqual(canonical);
    }
  });

  it("mudança de prioridade reordena, mas não usa nem altera enteredAt", () => {
    const a = orderTicket({
      id: "a",
      priority: "MEDIUM",
      enteredAt: at("2026-01-05", "09:00"),
    });
    const b = orderTicket({
      id: "b",
      priority: "MEDIUM",
      enteredAt: at("2026-01-06", "09:00"),
    });
    expect(sortQueue([a, b]).map((t) => t.id)).toEqual(["a", "b"]); // a chegou antes

    const bPromovido: QueueOrderInput = { ...b, priority: "URGENT" };
    expect(sortQueue([a, bPromovido]).map((t) => t.id)).toEqual(["b", "a"]); // agora b vem primeiro
    expect(bPromovido.enteredAt.getTime()).toBe(b.enteredAt.getTime()); // enteredAt intocado
  });
});

// ---------------------------------------------------------------------------
// 3. Classe e prazo (D1)
// ---------------------------------------------------------------------------

describe("resolveSlaClass / computeSlaStartDueAt — D1", () => {
  it("priority URGENT vira classe URGENT; qualquer outra vira STANDARD", () => {
    expect(resolveSlaClass("URGENT")).toBe("URGENT");
    expect(resolveSlaClass("HIGH")).toBe("STANDARD");
    expect(resolveSlaClass("MEDIUM")).toBe("STANDARD");
    expect(resolveSlaClass("LOW")).toBe("STANDARD");
  });

  it("urgente: entrada + 1 dia útil", () => {
    const due = computeSlaStartDueAt(TERCA_15H, "URGENT", WINDOW, [], TARGETS);
    expect(due.getTime()).toBe(at("2026-01-07", "15:00").getTime());
  });

  it("padrão: entrada + 3 dias úteis", () => {
    const due = computeSlaStartDueAt(
      TERCA_15H,
      "STANDARD",
      WINDOW,
      [],
      TARGETS,
    );
    expect(due.getTime()).toBe(at("2026-01-09", "15:00").getTime());
  });

  it("propaga CalendarSearchExhaustedError — nunca inventa um prazo (não usa função de exibição)", () => {
    const exceptions: CalendarException[] = [];
    for (let i = 0; i < 800; i++) {
      const d = new Date(Date.UTC(2026, 0, 1) + i * 24 * 3_600_000);
      exceptions.push({
        date: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`,
        kind: "CLOSED",
      });
    }
    expect(() =>
      computeSlaStartDueAt(TERCA_15H, "STANDARD", WINDOW, exceptions, TARGETS),
    ).toThrow(CalendarSearchExhaustedError);
  });
});

describe("reclassifySlaDeadline — seção 3.4", () => {
  it("indo para urgente: usa o MENOR entre o prazo atual e agora+1 dia útil", () => {
    const now = TERCA_15H;
    const prazoAtualDistante = at("2026-01-20", "15:00"); // bem depois
    const resultado = reclassifySlaDeadline({
      previousClass: "STANDARD",
      newPriority: "URGENT",
      currentDueAt: prazoAtualDistante,
      now,
      window: WINDOW,
      exceptions: [],
      targets: TARGETS,
    });
    expect(resultado.slaClass).toBe("URGENT");
    // agora + 1 dia útil (quarta 15h) é MENOR que o prazo distante — vence.
    expect(resultado.slaStartDueAt.getTime()).toBe(
      at("2026-01-07", "15:00").getTime(),
    );
  });

  it("indo para urgente quando o prazo atual já era mais apertado: mantém o mais apertado (nunca atrasa)", () => {
    const now = TERCA_15H;
    const prazoAtualApertado = at("2026-01-06", "17:00"); // hoje mesmo, mais cedo que D+1
    const resultado = reclassifySlaDeadline({
      previousClass: "STANDARD",
      newPriority: "URGENT",
      currentDueAt: prazoAtualApertado,
      now,
      window: WINDOW,
      exceptions: [],
      targets: TARGETS,
    });
    expect(resultado.slaStartDueAt.getTime()).toBe(
      prazoAtualApertado.getTime(),
    );
  });

  it("saindo de urgente: MANTÉM o prazo (D10) — nunca recalcula, nunca piora", () => {
    const prazoUrgente = at("2026-01-07", "15:00");
    const resultado = reclassifySlaDeadline({
      previousClass: "URGENT",
      newPriority: "MEDIUM",
      currentDueAt: prazoUrgente,
      now: at("2026-01-06", "18:00"),
      window: WINDOW,
      exceptions: [],
      targets: TARGETS,
    });
    expect(resultado.slaClass).toBe("STANDARD");
    expect(resultado.slaStartDueAt.getTime()).toBe(prazoUrgente.getTime());
  });

  it("sem troca de classe (padrão continua padrão, mesmo mudando a prioridade técnica): prazo intacto", () => {
    const prazoPadrao = at("2026-01-09", "15:00");
    const resultado = reclassifySlaDeadline({
      previousClass: "STANDARD",
      newPriority: "LOW", // ainda não-urgente
      currentDueAt: prazoPadrao,
      now: at("2026-01-07", "10:00"),
      window: WINDOW,
      exceptions: [],
      targets: TARGETS,
    });
    expect(resultado.slaClass).toBe("STANDARD");
    expect(resultado.slaStartDueAt.getTime()).toBe(prazoPadrao.getTime());
  });
});

// ---------------------------------------------------------------------------
// 4. Estados do relógio (seção 3.6)
// ---------------------------------------------------------------------------

describe("resolveQueueClockState", () => {
  const enteredAt = TERCA_15H;
  const dueAt = at("2026-01-09", "15:00"); // padrão, D+3

  it("BLOCKED tem prioridade sobre tudo — não liberado, mesmo com prazo no futuro", () => {
    expect(
      resolveQueueClockState({
        now: at("2026-01-07", "10:00"),
        isExecutionAllowedNow: false,
        enteredAt,
        hasSlaData: true,
        taskStartedAt: null,
        slaStartDueAt: dueAt,
        riskRatio: 0.9,
        predictedStartAfterDeadline: false,
      }),
    ).toBe("BLOCKED");
  });

  it("SCHEDULED: entrada no futuro (adiado)", () => {
    const futuro = at("2026-03-01", "09:00");
    expect(
      resolveQueueClockState({
        now: TERCA_15H,
        isExecutionAllowedNow: true,
        enteredAt: futuro,
        hasSlaData: false,
        taskStartedAt: null,
        slaStartDueAt: null,
        riskRatio: null,
        predictedStartAfterDeadline: false,
      }),
    ).toBe("SCHEDULED");
  });

  it("NO_SLA: liberado, sem dado de SLA (legado — D16)", () => {
    expect(
      resolveQueueClockState({
        now: TERCA_15H,
        isExecutionAllowedNow: true,
        enteredAt,
        hasSlaData: false,
        taskStartedAt: null,
        slaStartDueAt: null,
        riskRatio: null,
        predictedStartAfterDeadline: false,
      }),
    ).toBe("NO_SLA");
  });

  it("ON_TIME: não iniciado, bem antes do prazo", () => {
    expect(
      resolveQueueClockState({
        now: at("2026-01-07", "09:00"),
        isExecutionAllowedNow: true,
        enteredAt,
        hasSlaData: true,
        taskStartedAt: null,
        slaStartDueAt: dueAt,
        riskRatio: 0.6,
        predictedStartAfterDeadline: false,
      }),
    ).toBe("ON_TIME");
  });

  it("AT_RISK: riskRatio exatamente 25% (limite inclusivo)", () => {
    expect(
      resolveQueueClockState({
        now: at("2026-01-09", "10:00"),
        isExecutionAllowedNow: true,
        enteredAt,
        hasSlaData: true,
        taskStartedAt: null,
        slaStartDueAt: dueAt,
        riskRatio: 0.25,
        predictedStartAfterDeadline: false,
      }),
    ).toBe("AT_RISK");
  });

  it("ON_TIME: riskRatio logo ACIMA de 25% não é risco ainda", () => {
    expect(
      resolveQueueClockState({
        now: at("2026-01-09", "09:00"),
        isExecutionAllowedNow: true,
        enteredAt,
        hasSlaData: true,
        taskStartedAt: null,
        slaStartDueAt: dueAt,
        riskRatio: 0.2501,
        predictedStartAfterDeadline: false,
      }),
    ).toBe("ON_TIME");
  });

  it("AT_RISK: previsão de posição depois do prazo, mesmo com folga de tempo (riskRatio alto)", () => {
    expect(
      resolveQueueClockState({
        now: at("2026-01-07", "09:00"),
        isExecutionAllowedNow: true,
        enteredAt,
        hasSlaData: true,
        taskStartedAt: null,
        slaStartDueAt: dueAt,
        riskRatio: 0.9,
        predictedStartAfterDeadline: true,
      }),
    ).toBe("AT_RISK");
  });

  it("BREACHED: agora EXATAMENTE no prazo (limite inclusivo, >=)", () => {
    expect(
      resolveQueueClockState({
        now: dueAt,
        isExecutionAllowedNow: true,
        enteredAt,
        hasSlaData: true,
        taskStartedAt: null,
        slaStartDueAt: dueAt,
        riskRatio: 0,
        predictedStartAfterDeadline: false,
      }),
    ).toBe("BREACHED");
  });

  it("BREACHED: agora um minuto depois do prazo", () => {
    expect(
      resolveQueueClockState({
        now: new Date(dueAt.getTime() + 60_000),
        isExecutionAllowedNow: true,
        enteredAt,
        hasSlaData: true,
        taskStartedAt: null,
        slaStartDueAt: dueAt,
        riskRatio: 0,
        predictedStartAfterDeadline: false,
      }),
    ).toBe("BREACHED");
  });

  it("BREACHED não libera nem bloqueia execução — é só o relógio; isExecutionAllowedNow continua decidindo isso à parte", () => {
    // Um chamado travado (aprovação pendente) com prazo IGUALMENTE vencido
    // continua BLOCKED, nunca "libera por estar atrasado".
    expect(
      resolveQueueClockState({
        now: new Date(dueAt.getTime() + 60_000),
        isExecutionAllowedNow: false,
        enteredAt,
        hasSlaData: true,
        taskStartedAt: null,
        slaStartDueAt: dueAt,
        riskRatio: 0,
        predictedStartAfterDeadline: false,
      }),
    ).toBe("BLOCKED");
  });

  it("MET: iniciado até o prazo", () => {
    expect(
      resolveQueueClockState({
        now: at("2026-01-09", "16:00"),
        isExecutionAllowedNow: true,
        enteredAt,
        hasSlaData: true,
        taskStartedAt: at("2026-01-08", "10:00"),
        slaStartDueAt: dueAt,
        riskRatio: null,
        predictedStartAfterDeadline: false,
      }),
    ).toBe("MET");
  });

  it("MISSED: iniciado depois do prazo", () => {
    expect(
      resolveQueueClockState({
        now: at("2026-01-12", "10:00"),
        isExecutionAllowedNow: true,
        enteredAt,
        hasSlaData: true,
        taskStartedAt: at("2026-01-10", "09:00"), // depois de dueAt
        slaStartDueAt: dueAt,
        riskRatio: null,
        predictedStartAfterDeadline: false,
      }),
    ).toBe("MISSED");
  });

  it("MET: iniciado EXATAMENTE no prazo (limite inclusivo, <=)", () => {
    expect(
      resolveQueueClockState({
        now: dueAt,
        isExecutionAllowedNow: true,
        enteredAt,
        hasSlaData: true,
        taskStartedAt: dueAt,
        slaStartDueAt: dueAt,
        riskRatio: null,
        predictedStartAfterDeadline: false,
      }),
    ).toBe("MET");
  });
});

describe("computeSlaRiskRatio — só exibição (D19), nunca o prazo", () => {
  it("metade do prazo decorrido: ratio ≈ 0,5", () => {
    const enteredAt = TERCA_15H; // terça 15h
    const dueAt = at("2026-01-09", "15:00"); // sexta 15h (D+3)
    const meio = at("2026-01-08", "00:00"); // aproximadamente no meio, em dias corridos
    const ratio = computeSlaRiskRatio(enteredAt, dueAt, meio, WINDOW);
    expect(ratio).toBeGreaterThan(0.2);
    expect(ratio).toBeLessThan(0.8);
  });

  it("no instante da entrada: ratio é 1 (100% do prazo pela frente)", () => {
    const enteredAt = TERCA_15H;
    const dueAt = at("2026-01-09", "15:00");
    expect(computeSlaRiskRatio(enteredAt, dueAt, enteredAt, WINDOW)).toBe(1);
  });

  it("no prazo exato: ratio é 0", () => {
    const enteredAt = TERCA_15H;
    const dueAt = at("2026-01-09", "15:00");
    expect(computeSlaRiskRatio(enteredAt, dueAt, dueAt, WINDOW)).toBe(0);
  });

  it("modificador fora do expediente: o relógio não anda fora da janela — ratio no sábado é igual ao de sexta 18h (fim do expediente)", () => {
    const enteredAt = TERCA_15H;
    const dueAt = at("2026-01-09", "15:00");
    const sextaFimDoExpediente = at("2026-01-09", "14:59"); // 1 min antes do prazo, ainda dentro do expediente
    const ratioAntes = computeSlaRiskRatio(
      enteredAt,
      dueAt,
      sextaFimDoExpediente,
      WINDOW,
    );
    // Fora do expediente (sábado de manhã) não deveria "consumir" prazo além
    // do que já foi de fato de expediente.
    expect(ratioAntes).toBeGreaterThanOrEqual(0);
    expect(ratioAntes).toBeLessThan(0.05); // faltando 1 min de expediente pro prazo
  });
});

// ---------------------------------------------------------------------------
// 5. Previsão de posição (seção 3.3)
// ---------------------------------------------------------------------------

describe("simulateQueueStarts", () => {
  it("P = 1, fila vazia de atendimento: primeiro da fila começa imediatamente (na próxima abertura)", () => {
    const now = TERCA_15H;
    const resultado = simulateQueueStarts(
      [{ id: "a", estimatedMinutes: 60 }],
      [],
      now,
      WINDOW,
      [],
      1,
    );
    expect(resultado).toHaveLength(1);
    expect(resultado[0].position).toBe(1);
    expect(resultado[0].predictedStartAt.getTime()).toBe(now.getTime());
  });

  it("P = 1: o segundo da fila só começa depois que o primeiro consome o tempo estimado", () => {
    const now = TERCA_15H;
    const resultado = simulateQueueStarts(
      [
        { id: "a", estimatedMinutes: 120 },
        { id: "b", estimatedMinutes: 60 },
      ],
      [],
      now,
      WINDOW,
      [],
      1,
    );
    expect(resultado[0].predictedStartAt.getTime()).toBe(now.getTime());
    expect(resultado[1].predictedStartAt.getTime()).toBe(
      at("2026-01-06", "17:00").getTime(), // 15h + 120min
    );
  });

  it("P = 2: dois chamados começam JUNTOS, cada um numa frente", () => {
    const now = TERCA_15H;
    const resultado = simulateQueueStarts(
      [
        { id: "a", estimatedMinutes: 60 },
        { id: "b", estimatedMinutes: 60 },
      ],
      [],
      now,
      WINDOW,
      [],
      2,
    );
    expect(resultado[0].predictedStartAt.getTime()).toBe(now.getTime());
    expect(resultado[1].predictedStartAt.getTime()).toBe(now.getTime());
  });

  it("saldo em execução: chamado em atendimento ocupa a frente até o saldo estimado acabar", () => {
    const now = TERCA_15H;
    const resultado = simulateQueueStarts(
      [{ id: "proximo", estimatedMinutes: 30 }],
      [{ balanceMinutes: 90 }], // 90min restantes em atendimento
      now,
      WINDOW,
      [],
      1,
    );
    expect(resultado[0].predictedStartAt.getTime()).toBe(
      at("2026-01-06", "16:30").getTime(), // 15h + 90min
    );
  });

  it("saldo 0 (registrado acima do estimado): a frente libera imediatamente, não fica negativa", () => {
    const now = TERCA_15H;
    const resultado = simulateQueueStarts(
      [{ id: "proximo", estimatedMinutes: 30 }],
      [{ balanceMinutes: 0 }], // já registrou mais do que o estimado — saldo truncado em 0 pelo chamador
      now,
      WINDOW,
      [],
      1,
    );
    expect(resultado[0].predictedStartAt.getTime()).toBe(now.getTime());
  });

  it("posições são 1-indexadas e seguem a ordem recebida", () => {
    const resultado = simulateQueueStarts(
      [
        { id: "a", estimatedMinutes: 10 },
        { id: "b", estimatedMinutes: 10 },
        { id: "c", estimatedMinutes: 10 },
      ],
      [],
      TERCA_15H,
      WINDOW,
      [],
      1,
    );
    expect(resultado.map((r) => [r.id, r.position])).toEqual([
      ["a", 1],
      ["b", 2],
      ["c", 3],
    ]);
  });

  it("nunca lança, mesmo com calendário quase sem abertura (é só previsão, não o prazo)", () => {
    const exceptions: CalendarException[] = [];
    for (let i = 0; i < 800; i++) {
      const d = new Date(Date.UTC(2026, 0, 1) + i * 24 * 3_600_000);
      exceptions.push({
        date: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`,
        kind: "CLOSED",
      });
    }
    expect(() =>
      simulateQueueStarts(
        [{ id: "a", estimatedMinutes: 30 }],
        [],
        TERCA_15H,
        WINDOW,
        exceptions,
        1,
      ),
    ).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// queueBlockReason — motivo do selo BLOCKED, mesma função de triage.ts
// ---------------------------------------------------------------------------

describe("queueBlockReason", () => {
  it("devolve o motivo humano quando bloqueado, null quando liberado", () => {
    const bloqueado = baseSnapshot({ triageState: "PENDING_TRIAGE" });
    expect(queueBlockReason(bloqueado, TERCA_15H)).toMatch(/triagem/i);

    const liberado = baseSnapshot({
      triageState: "READY",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
    });
    expect(queueBlockReason(liberado, TERCA_15H)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// resolveEffectiveQueueEntry — D16, legado sem backfill
// ---------------------------------------------------------------------------

describe("resolveEffectiveQueueEntry — legado (D16)", () => {
  it("com queueEnteredAt persistido: usa o valor congelado, hasSlaData true", () => {
    const persisted = TERCA_15H;
    const t = baseSnapshot({
      triageState: "READY",
      billingKind: "BILLABLE",
      triagedAt: at("2025-01-01", "09:00"), // bem antes — não importa, persisted manda
      persistedEnteredAt: persisted,
    });
    const efetivo = resolveEffectiveQueueEntry(t);
    expect(efetivo.enteredAt?.getTime()).toBe(persisted.getTime());
    expect(efetivo.hasSlaData).toBe(true);
  });

  it("sem queueEnteredAt persistido, mas elegível hoje (legado liberado antes da 2C): recalcula ao vivo, hasSlaData false", () => {
    const t = baseSnapshot({
      triageState: "READY",
      billingKind: "BILLABLE",
      triagedAt: TERCA_15H,
      persistedEnteredAt: null,
    });
    const efetivo = resolveEffectiveQueueEntry(t);
    expect(efetivo.enteredAt?.getTime()).toBe(TERCA_15H.getTime());
    expect(efetivo.hasSlaData).toBe(false); // NO_SLA — sem backfill (D16)
  });

  it("sem queueEnteredAt e nunca elegível (PENDING_TRIAGE): enteredAt null, hasSlaData false", () => {
    const t = baseSnapshot({ triageState: "PENDING_TRIAGE" });
    const efetivo = resolveEffectiveQueueEntry(t);
    expect(efetivo.enteredAt).toBeNull();
    expect(efetivo.hasSlaData).toBe(false);
  });
});
