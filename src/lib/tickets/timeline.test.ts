import { describe, expect, it } from "vitest";
import {
  aggregateTimeEntries,
  buildTicketTimeline,
  MAX_TIME_BUCKETS,
  toRequesterTimeline,
  type TimelineCycleInput,
  type TimelineSources,
} from "./timeline";

const T0 = new Date("2026-09-01T12:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

function cycle(over: Partial<TimelineCycleInput> = {}): TimelineCycleInput {
  return {
    id: "c1",
    cycle: 1,
    status: "AWAITING_REQUESTER",
    requestedAt: at(100),
    requestedById: "u-tec",
    deliveredAt: null,
    deadlineAt: null,
    respondedAt: null,
    contestReason: null,
    reopenSlaDueAt: null,
    managerDecision: null,
    managerDecisionAt: null,
    managerDecisionById: null,
    managerJustification: null,
    closedAt: null,
    closureReason: null,
    feedbackRating: null,
    feedbackComment: null,
    feedbackAt: null,
    ...over,
  };
}

function sources(over: Partial<TimelineSources> = {}): TimelineSources {
  return {
    ticket: {
      id: "t1",
      createdAt: T0,
      requesterName: "Maria",
      source: "public",
      triagedAt: null,
      triagedById: null,
      priority: "HIGH",
      billingKind: "PENDING",
      billingDecisionAt: null,
      billingDecisionById: null,
      billingReason: null,
      hourlyRateCentsSnapshot: null,
      estimatedAmountCents: null,
      closedAt: null,
      closureReason: null,
    },
    events: [],
    cycles: [],
    tasks: [],
    timeEntries: [],
    ticketEmails: [],
    queuedEmails: [],
    billingRuns: null,
    userNames: new Map([
      ["u-tec", "Técnico Ana"],
      ["u-gestor", "Gestor Bruno"],
    ]),
    canSeeFinance: false,
    timeZone: "America/Sao_Paulo",
    ...over,
  };
}

const ev = (
  id: string,
  type: string,
  min: number,
  metadata: unknown = {},
  createdById: string | null = "u-tec",
) => ({
  id,
  type,
  message: `msg ${type}`,
  metadata,
  createdAt: at(min),
  createdById,
});

describe("buildTicketTimeline — ordem e fontes", () => {
  it("ordena por instante, do mais antigo, com empate estável", () => {
    const items = buildTicketTimeline(
      sources({
        events: [
          ev("e3", "ticket.queue_entered", 30, {
            slaClass: "STANDARD",
            slaStartDueAt: at(600).toISOString(),
          }),
          ev("e1", "ticket.created", 0, { source: "public" }, null),
          ev("e2", "ticket.triaged", 20, { estimatedMinutes: 90 }),
        ],
      }),
    );
    expect(items.map((i) => i.type)).toEqual([
      "ticket.created",
      "ticket.triaged",
      "ticket.queue_entered",
    ]);
    const fila = items[2];
    expect(fila.category).toBe("SLA");
    expect(fila.details).toEqual([
      { label: "Classe", value: "Padrão", kind: "text" },
      {
        label: "Prazo para início",
        value: at(600).toISOString(),
        kind: "datetime",
      },
    ]);
  });

  it("legado sem trilha: usa os marcos do Ticket, sem inventar o resto", () => {
    const items = buildTicketTimeline(
      sources({
        ticket: {
          ...sources().ticket,
          triagedAt: at(10),
          closedAt: at(500),
          closureReason: null,
        },
      }),
    );
    expect(items.map((i) => i.type)).toEqual([
      "ticket.created",
      "ticket.triaged",
      "ticket.closed",
    ]);
    expect(items[2].description).toBeNull();
    expect(items.every((i) => i.source === "TICKET")).toBe(true);
  });

  it("evento da trilha substitui o marco do Ticket (sem duplicar)", () => {
    const items = buildTicketTimeline(
      sources({
        ticket: { ...sources().ticket, triagedAt: at(10) },
        events: [ev("e1", "ticket.created", 0), ev("e2", "ticket.triaged", 10)],
      }),
    );
    expect(items.filter((i) => i.type === "ticket.triaged")).toHaveLength(1);
    expect(items.filter((i) => i.type === "ticket.created")).toHaveLength(1);
  });
});

describe("ciclos de encerramento (2D)", () => {
  it("aceite: confirmação solicitada, aceite e encerramento", () => {
    const items = buildTicketTimeline(
      sources({
        events: [
          ev(
            "e9",
            "ticket.closed",
            210,
            { cycle: 1, closureReason: "REQUESTER_ACCEPTED" },
            null,
          ),
        ],
        cycles: [
          cycle({
            status: "ACCEPTED",
            deliveredAt: at(105),
            respondedAt: at(200),
            closedAt: at(210),
            closureReason: "REQUESTER_ACCEPTED",
          }),
        ],
      }),
    );
    const types = items.map((i) => i.type);
    expect(types).toContain("closure.requested");
    expect(types).toContain("closure.email_delivered");
    expect(types).toContain("closure.accepted");
    const closed = items.find((i) => i.type === "ticket.closed");
    expect(closed?.description).toBe("Solicitante confirmou");
  });

  it("contestação: motivo, SLA de reabertura e decisão do gestor; vários ciclos", () => {
    const items = buildTicketTimeline(
      sources({
        events: [
          ev(
            "e1",
            "ticket.reopened",
            201,
            {
              source: "REQUESTER_CONTESTATION",
              reopenSlaDueAt: at(1600).toISOString(),
            },
            null,
          ),
          ev("e2", "ticket.priority_changed", 201, {
            from: "MEDIUM",
            to: "URGENT",
            reason: "Contestação",
          }),
        ],
        cycles: [
          cycle({
            status: "CONTESTED",
            respondedAt: at(200),
            contestReason: "Ainda não funciona",
            reopenSlaDueAt: at(1600),
            managerDecision: "CONFIRM_REOPEN",
            managerDecisionAt: at(300),
            managerDecisionById: "u-gestor",
            managerJustification: "Procede",
          }),
          cycle({
            id: "c2",
            cycle: 2,
            requestedAt: at(900),
            status: "AWAITING_REQUESTER",
          }),
        ],
      }),
    );
    const contest = items.find((i) => i.type === "closure.contested");
    expect(contest?.details).toEqual([
      { label: "Motivo", value: "Ainda não funciona", kind: "text" },
    ]);
    const sla = items.find((i) => i.type === "sla.reopen");
    expect(sla?.details[0]).toMatchObject({
      label: "Novo parecer até",
      kind: "datetime",
    });
    const manager = items.find((i) => i.type === "closure.manager_decision");
    expect(manager).toMatchObject({
      actor: "Gestor Bruno",
      visibility: "INTERNAL",
    });
    expect(items.find((i) => i.type === "ticket.reopened")?.title).toBe(
      "Chamado reaberto por contestação",
    );
    expect(
      items.find((i) => i.type === "ticket.priority_changed")?.description,
    ).toBe("Média → Urgente");
    expect(items.filter((i) => i.type === "closure.requested")).toHaveLength(2);
  });

  it("encerramento automático NÃO é apresentado como aceite", () => {
    const items = buildTicketTimeline(
      sources({
        events: [
          ev(
            "e1",
            "ticket.closed",
            3000,
            { closureReason: "NO_REQUESTER_RESPONSE" },
            null,
          ),
        ],
        cycles: [
          cycle({
            status: "AUTO_CLOSED",
            deliveredAt: at(110),
            closedAt: at(3000),
            closureReason: "NO_REQUESTER_RESPONSE",
          }),
        ],
      }),
    );
    expect(items.some((i) => i.type === "closure.accepted")).toBe(false);
    expect(
      items.find((i) => i.type === "closure.no_response")?.description,
    ).toMatch(/não conta como aceite/);
    expect(items.find((i) => i.type === "ticket.closed")?.description).toBe(
      "Sem resposta no prazo",
    );
  });

  it("eventos da trilha que o ciclo já representa não duplicam", () => {
    const items = buildTicketTimeline(
      sources({
        events: [
          ev("e1", "ticket.closure_confirmation_requested", 100),
          ev("e2", "ticket.requester_accepted", 200, {}, null),
          ev("e3", "ticket.feedback_received", 300, {}, null),
        ],
        cycles: [
          cycle({
            status: "ACCEPTED",
            respondedAt: at(200),
            feedbackAt: at(300),
            feedbackRating: 4,
          }),
        ],
      }),
    );
    expect(items.filter((i) => i.source === "EVENT")).toHaveLength(0);
    expect(items.find((i) => i.type === "feedback.received")?.title).toBe(
      "Avaliação recebida: 4/5",
    );
  });

  it("calendário indisponível na contestação: diz isso, não inventa prazo", () => {
    const items = buildTicketTimeline(
      sources({
        cycles: [
          cycle({
            status: "CONTESTED",
            respondedAt: at(200),
            contestReason: "x",
          }),
        ],
      }),
    );
    const sla = items.find((i) => i.type === "sla.reopen");
    expect(sla?.details).toEqual([]);
    expect(sla?.description).toMatch(/calendário indisponível/);
  });
});

describe("segurança do conteúdo", () => {
  it("metadata cru nunca aparece: só as chaves lidas por tipo", () => {
    const items = buildTicketTimeline(
      sources({
        events: [
          ev("e1", "ticket.queue_entered", 10, {
            slaClass: "URGENT",
            requesterEmail: "vazou@example.test",
            token: "tok-secreto",
          }),
          ev("e2", "ticket.algo_novo", 20, { cpf: "123.456.789-00" }),
        ],
      }),
    );
    const json = JSON.stringify(items);
    expect(json).not.toContain("vazou@example.test");
    expect(json).not.toContain("tok-secreto");
    expect(json).not.toContain("123.456.789-00");
    const unknown = items.find((i) => i.type === "ticket.algo_novo");
    expect(unknown).toMatchObject({
      category: "SYSTEM",
      visibility: "INTERNAL",
      details: [],
    });
  });

  it("valores em dinheiro só com Financeiro", () => {
    const base = sources({
      ticket: {
        ...sources().ticket,
        billingKind: "BILLABLE",
        billingDecisionAt: at(15),
        hourlyRateCentsSnapshot: 15000,
        estimatedAmountCents: 30000,
      },
      events: [
        ev("e1", "ticket.triaged", 15, {
          estimatedMinutes: 120,
          estimatedAmountCents: 30000,
        }),
      ],
      billingRuns: [
        {
          runId: "r1",
          status: "INVOICED",
          createdAt: at(5000),
          finalizedAt: at(5100),
          invoicedAt: at(5200),
          cancelledAt: null,
          billableSeconds: 7200,
          nonBillableSeconds: 0,
          amountCents: 30000,
          released: false,
        },
      ],
    });
    const semFin = buildTicketTimeline({ ...base, canSeeFinance: false });
    expect(
      semFin.flatMap((i) => i.details).some((d) => d.kind === "money"),
    ).toBe(false);
    expect(semFin.some((i) => i.source === "BILLING")).toBe(false);
    expect(semFin.find((i) => i.type === "finance.classified")?.title).toBe(
      "Classificado como Faturável",
    );

    const comFin = buildTicketTimeline({ ...base, canSeeFinance: true });
    expect(
      comFin.flatMap((i) => i.details).filter((d) => d.kind === "money").length,
    ).toBeGreaterThan(0);
    expect(comFin.map((i) => i.type)).toEqual(
      expect.arrayContaining([
        "finance.billing_included",
        "finance.billing_finalized",
        "finance.billing_invoiced",
      ]),
    );
  });
});

describe("toRequesterTimeline — visão do solicitante", () => {
  const rich = sources({
    canSeeFinance: true,
    ticket: {
      ...sources().ticket,
      billingKind: "BILLABLE",
      billingDecisionAt: at(15),
      billingReason: "Fora do escopo do contrato",
      estimatedAmountCents: 30000,
    },
    events: [
      ev("e1", "ticket.created", 0, {}, null),
      ev("e2", "ticket.triaged", 15, {
        estimatedAmountCents: 30000,
        estimatedMinutes: 60,
      }),
      ev("e3", "ticket.priority_changed", 16, {
        from: "LOW",
        to: "HIGH",
        reason: "Cliente VIP interno",
      }),
      ev("e4", "ticket.client_approved", 20, { reason: "ok interno" }, null),
    ],
    tasks: [
      {
        id: "k1",
        title: "Corrigir login",
        createdAt: at(21),
        startedAt: at(30),
        completedAt: at(90),
        assigneeName: "Técnico Ana",
      },
    ],
    timeEntries: [
      {
        taskId: "k1",
        performedById: "u-tec",
        seconds: 3600,
        startedAt: at(30),
        endedAt: at(90),
      },
    ],
    cycles: [
      cycle({
        status: "CONTESTED",
        respondedAt: at(200),
        contestReason: "Continua quebrado",
        managerDecision: "CLOSE",
        managerDecisionAt: at(300),
        managerDecisionById: "u-gestor",
        managerJustification: "Justificativa sigilosa",
      }),
    ],
    ticketEmails: [
      {
        id: "m1",
        kind: "OPENING",
        status: "SENT",
        sentAt: at(1),
        attemptedAt: at(1),
        createdAt: at(1),
      },
      {
        id: "m2",
        kind: "EXECUTION_STARTED",
        status: "SENT",
        sentAt: at(31),
        attemptedAt: at(31),
        createdAt: at(31),
      },
    ],
    queuedEmails: [
      {
        id: "q1",
        eventKey: "ticket.closure_confirmation_requested",
        eventLabel: "Confirmação",
        status: "SENT",
        sentAt: at(101),
        createdAt: at(100),
      },
    ],
    billingRuns: [
      {
        runId: "r1",
        status: "DRAFT",
        createdAt: at(400),
        finalizedAt: null,
        invoicedAt: null,
        cancelledAt: null,
        billableSeconds: 3600,
        nonBillableSeconds: 0,
        amountCents: 15000,
        released: false,
      },
    ],
  });

  it("só itens REQUESTER_VISIBLE, sem autor e sem nada interno", () => {
    const items = toRequesterTimeline(rich);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.visibility === "REQUESTER_VISIBLE")).toBe(true);
    expect(items.every((i) => i.actor === null)).toBe(true);
    const json = JSON.stringify(items);
    for (const segredo of [
      "Técnico Ana",
      "Gestor Bruno",
      "Justificativa sigilosa",
      "Fora do escopo do contrato",
      "Cliente VIP interno",
      "ok interno",
      "Corrigir login",
    ]) {
      expect(json).not.toContain(segredo);
    }
    expect(
      items.flatMap((i) => i.details).some((d) => d.kind === "money"),
    ).toBe(false);
    expect(items.some((i) => i.category === "FINANCE")).toBe(false);
    expect(items.some((i) => i.type === "time.logged")).toBe(false);
  });

  it("o próprio motivo de contestação e o início do atendimento aparecem", () => {
    const items = toRequesterTimeline(rich);
    const contest = items.find((i) => i.type === "closure.contested");
    expect(contest?.title).toBe("Você contestou a solução");
    expect(contest?.details[0]?.value).toBe("Continua quebrado");
    expect(items.find((i) => i.type === "task.started")?.description).toBe(
      "A equipe começou a trabalhar no seu chamado.",
    );
    expect(items.some((i) => i.type === "email.execution_started")).toBe(true);
    expect(items.some((i) => i.type === "email.opening")).toBe(false);
  });

  it("a visão da equipe do mesmo chamado tem os itens internos", () => {
    const team = buildTicketTimeline(rich);
    expect(team.some((i) => i.visibility === "INTERNAL")).toBe(true);
    expect(team.find((i) => i.type === "time.logged")?.actor).toBe(
      "Técnico Ana",
    );
  });
});

describe("aggregateTimeEntries", () => {
  it("agrupa por tarefa × executor × dia local e ignora zero", () => {
    const buckets = aggregateTimeEntries(
      [
        {
          taskId: "k1",
          performedById: "u1",
          seconds: 600,
          startedAt: new Date("2026-09-01T13:00:00Z"),
          endedAt: new Date("2026-09-01T13:10:00Z"),
        },
        {
          taskId: "k1",
          performedById: "u1",
          seconds: 1200,
          startedAt: new Date("2026-09-01T18:00:00Z"),
          endedAt: new Date("2026-09-01T18:20:00Z"),
        },
        // 01h UTC do dia 2 = 22h do dia 1 em São Paulo: mesmo dia local.
        {
          taskId: "k1",
          performedById: "u1",
          seconds: 300,
          startedAt: new Date("2026-09-02T01:00:00Z"),
          endedAt: new Date("2026-09-02T01:05:00Z"),
        },
        {
          taskId: "k1",
          performedById: "u2",
          seconds: 60,
          startedAt: new Date("2026-09-01T13:00:00Z"),
          endedAt: new Date("2026-09-01T13:01:00Z"),
        },
        {
          taskId: "k1",
          performedById: "u1",
          seconds: 0,
          startedAt: new Date("2026-09-03T13:00:00Z"),
          endedAt: new Date("2026-09-03T13:00:00Z"),
        },
      ],
      "America/Sao_Paulo",
    );
    expect(buckets).toHaveLength(2);
    const u1 = buckets.find((b) => b.performedById === "u1");
    expect(u1).toMatchObject({ day: "2026-09-01", seconds: 2100, entries: 3 });
  });

  it("a timeline limita os itens de apontamento", () => {
    const entries = Array.from({ length: MAX_TIME_BUCKETS + 30 }, (_, i) => ({
      taskId: "k1",
      performedById: "u1",
      seconds: 60,
      startedAt: new Date(Date.UTC(2026, 0, 1 + i, 15)),
      endedAt: new Date(Date.UTC(2026, 0, 1 + i, 15, 1)),
    }));
    const items = buildTicketTimeline(sources({ timeEntries: entries }));
    expect(items.filter((i) => i.type === "time.logged")).toHaveLength(
      MAX_TIME_BUCKETS,
    );
  });
});

describe("comunicação manual (2E)", () => {
  const comm = ev(
    "e9",
    "ticket.communication_sent",
    50,
    {
      templateId: "parecer",
      templateLabel: "Parecer técnico",
      outcome: "QUEUED",
      queueId: "q1",
      requestId: "r1",
    },
    "u-gestor",
  );

  it("equipe vê modelo, autor e situação da entrega", () => {
    const [item] = buildTicketTimeline(sources({ events: [comm] })).filter(
      (i) => i.type === "ticket.communication_sent",
    );
    expect(item).toMatchObject({
      category: "COMMUNICATION",
      title: "Mensagem enviada ao solicitante",
      description: "Modelo: Parecer técnico",
      actor: "Gestor Bruno",
    });
    expect(item.details).toEqual([
      {
        label: "Entrega",
        value: "Agendada para o horário comercial",
        kind: "text",
      },
    ]);
  });

  it("solicitante vê só que houve mensagem — sem autor, modelo ou ids", () => {
    const [item] = toRequesterTimeline(sources({ events: [comm] })).filter(
      (i) => i.type === "ticket.communication_sent",
    );
    expect(item).toMatchObject({
      title: "Mensagem da equipe",
      description: null,
      actor: null,
      details: [],
    });
    expect(JSON.stringify(item)).not.toMatch(/q1|r1|Gestor/);
  });

  it("a linha da fila da mesma mensagem não se repete: vira a situação atual", () => {
    const queued = (id: string, status: string) => ({
      id,
      eventKey: "ticket.client_response",
      eventLabel: "Comunicação manual ao solicitante",
      status,
      sentAt: status === "SENT" ? at(55) : null,
      createdAt: at(50),
    });
    const items = buildTicketTimeline(
      sources({
        events: [comm],
        queuedEmails: [queued("q1", "SENT"), queued("q2", "WAITING")],
      }),
    );
    const comms = items.filter((i) => i.category === "COMMUNICATION");
    expect(comms.map((i) => i.id)).toEqual(["event:e9", "queue:q2"]);
    expect(comms[0].details).toContainEqual({
      label: "Situação atual",
      value: "Enviado",
      kind: "text",
    });
    const [forRequester] = toRequesterTimeline(
      sources({ events: [comm], queuedEmails: [queued("q1", "SENT")] }),
    ).filter((i) => i.type === "ticket.communication_sent");
    expect(forRequester.details).toEqual([]);
  });
});
