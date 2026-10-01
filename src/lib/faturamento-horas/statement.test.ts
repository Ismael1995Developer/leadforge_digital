import { describe, expect, it } from "vitest";
import {
  buildClientStatement,
  fmtStatementHours,
  renderClientStatementHtml,
  statementPeriodLabel,
  statementSubject,
  type StatementInput,
  type StatementLineInput,
} from "./statement";

function line(over: Partial<StatementLineInput>): StatementLineInput {
  return {
    sourceType: "PROJECT_TIME",
    projectPlanId: "p1",
    ticketId: null,
    taskId: "t1",
    workedSeconds: 3600,
    hourlyRateCents: 15000,
    amountCents: 15000,
    billable: true,
    nonBillableReason: null,
    sourceOccurredAt: "2026-09-10T13:00:00.000Z",
    released: false,
    ...over,
  };
}

function input(over: Partial<StatementInput> = {}): StatementInput {
  const lines = over.lines ?? [
    line({ workedSeconds: 36000, amountCents: 150000 }),
    line({ workedSeconds: 28800, amountCents: 120000, taskId: "t2" }),
    line({
      sourceType: "TICKET_TIME",
      projectPlanId: null,
      ticketId: "k1",
      taskId: "t3",
      workedSeconds: 7200,
      hourlyRateCents: 18000,
      amountCents: 36000,
    }),
    line({
      sourceType: "BETA_MONITORING_FEE",
      workedSeconds: null,
      hourlyRateCents: null,
      amountCents: 20000,
      taskId: null,
    }),
    line({
      sourceType: "TICKET_TIME",
      projectPlanId: null,
      ticketId: "k2",
      workedSeconds: 1800,
      hourlyRateCents: null,
      amountCents: 0,
      billable: false,
      nonBillableReason: "NON_BILLABLE_WARRANTY",
    }),
  ];
  return {
    run: {
      status: "FINALIZED",
      periodStartDate: "2026-09-01",
      periodEndDate: "2026-09-30",
      timezone: "America/Sao_Paulo",
      projectAmountCents: 270000,
      ticketAmountCents: 36000,
      fixedFeesAmountCents: 20000,
      totalAmountCents: 326000,
    },
    clientName: "Clínica Aurora",
    projectNames: new Map([["p1", "Site institucional"]]),
    tickets: new Map([
      ["k1", { protocol: "OS-2026-000123", subject: "Erro no formulário" }],
      ["k2", { protocol: "OS-2026-000124", subject: "Ajuste de layout" }],
    ]),
    taskTitles: new Map([
      ["t1", "Página inicial"],
      ["t2", "Formulário de contato"],
      ["t3", "Correção do envio"],
    ]),
    mode: "RESUMIDO",
    ...over,
    lines,
  };
}

describe("statementPeriodLabel", () => {
  it("mês inteiro vira Mês/Ano", () => {
    expect(statementPeriodLabel("2026-09-01", "2026-09-30")).toBe(
      "Setembro/2026",
    );
    expect(statementPeriodLabel("2028-02-01", "2028-02-29")).toBe(
      "Fevereiro/2028",
    );
  });
  it("período parcial vira intervalo", () => {
    expect(statementPeriodLabel("2026-09-01", "2026-09-15")).toBe(
      "01/09/2026 a 15/09/2026",
    );
  });
});

describe("buildClientStatement", () => {
  it("agrupa projeto por taxa, chamado por protocolo e fees à parte", () => {
    const s = buildClientStatement(input());
    expect(s.periodLabel).toBe("Setembro/2026");
    expect(s.projects).toEqual([
      expect.objectContaining({
        label: "Site institucional",
        seconds: 64800,
        rateCents: 15000,
        amountCents: 270000,
        entries: [],
      }),
      expect.objectContaining({
        label: "Site institucional",
        detail: "Monitoramento Beta",
        seconds: null,
        amountCents: 20000,
      }),
    ]);
    expect(s.tickets).toEqual([
      expect.objectContaining({
        label: "OS-2026-000123 — Erro no formulário",
        seconds: 7200,
        rateCents: 18000,
        amountCents: 36000,
      }),
    ]);
    expect(s.summary).toEqual({
      projectsCents: 290000,
      ticketsCents: 36000,
      otherCents: 0,
      totalCents: 326000,
    });
    expect(s.issues).toEqual([]);
  });

  it("não faturável vai para cobertos e fica fora do total", () => {
    const s = buildClientStatement(input());
    expect(s.covered).toEqual([
      {
        label: "OS-2026-000124 — Ajuste de layout",
        seconds: 1800,
        reason: "Coberto pela garantia",
      },
    ]);
    expect(s.summary.totalCents).toBe(326000);
  });

  it("taxa diferente no mesmo projeto vira linha separada", () => {
    const s = buildClientStatement(
      input({
        lines: [
          line({ amountCents: 15000 }),
          line({ hourlyRateCents: 20000, amountCents: 20000 }),
        ],
        run: {
          ...input().run,
          projectAmountCents: 35000,
          ticketAmountCents: 0,
          fixedFeesAmountCents: 0,
          totalAmountCents: 35000,
        },
      }),
    );
    expect(s.projects.map((r) => r.rateCents)).toEqual([15000, 20000]);
    expect(s.issues).toEqual([]);
  });

  it("modo DETALHADO lista os apontamentos com data local e tarefa", () => {
    const s = buildClientStatement(input({ mode: "DETALHADO" }));
    expect(s.projects[0].entries).toEqual([
      {
        date: "10/09/2026",
        description: "Página inicial",
        seconds: 36000,
        amountCents: 150000,
      },
      {
        date: "10/09/2026",
        description: "Formulário de contato",
        seconds: 28800,
        amountCents: 120000,
      },
    ]);
  });

  it("linha liberada (estornada) não aparece", () => {
    const base = input();
    const s = buildClientStatement({
      ...base,
      lines: [...base.lines, line({ amountCents: 999999, released: true })],
    });
    expect(s.summary.projectsCents).toBe(290000);
    expect(s.issues).toEqual([]);
  });

  it("acusa inconsistência quando as linhas não batem com o fechamento", () => {
    const base = input();
    const s = buildClientStatement({
      ...base,
      run: { ...base.run, ticketAmountCents: 1, totalAmountCents: 326001 },
    });
    expect(s.issues).toEqual([
      "Horas de chamado não batem com o total do fechamento.",
      "A soma dos itens não bate com o total do fechamento.",
    ]);
  });
});

describe("renderClientStatementHtml", () => {
  it("monta as seções, o resumo e o assunto", () => {
    const s = buildClientStatement(input());
    const html = renderClientStatementHtml(s, {
      brandName: "MyFamily",
      greetingName: "Ana",
    });
    expect(statementSubject(s)).toBe("Relatório financeiro — Setembro/2026");
    expect(html).toContain("Olá, Ana.");
    expect(html).toContain(
      "Segue o resumo dos serviços realizados no período.",
    );
    for (const t of [
      ">Projetos</h2>",
      ">Chamados</h2>",
      "Atendimentos cobertos / sem cobrança",
      "Estes atendimentos não entram no total do período.",
      "Total do período",
      "R$ 3.260,00",
      "R$ 150,00/h",
      fmtStatementHours(64800),
    ])
      expect(html).toContain(t);
    expect(fmtStatementHours(64800)).toBe("18h00");
    expect(html).toContain("18h00 × R$ 150,00/h");
  });

  it("toda linha tem no máximo duas colunas (cabe no celular)", () => {
    const s = buildClientStatement(input({ mode: "DETALHADO" }));
    const html = renderClientStatementHtml(s, { brandName: "MyFamily" });
    const rows = html.match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows)
      expect((row.match(/<td/g) ?? []).length).toBeLessThanOrEqual(2);
  });

  it("nunca expõe custo, margem, colaborador, origem da taxa ou ids", () => {
    const s = buildClientStatement(input({ mode: "DETALHADO" }));
    const html = renderClientStatementHtml(s, { brandName: "MyFamily" });
    for (const forbidden of [
      /custo/i,
      /margem/i,
      /LaborCost/i,
      /TICKET_TRIAGE|PROJECT_DEFAULT|USER_SPACE/,
      /NON_BILLABLE_/,
      /"p1"|"k1"|"t1"/,
    ])
      expect(html).not.toMatch(forbidden);
  });

  it("escapa conteúdo vindo do banco", () => {
    const s = buildClientStatement(
      input({
        clientName: "<script>alert(1)</script>",
        projectNames: new Map([["p1", '<img src=x onerror="x">']]),
        mode: "DETALHADO",
        taskTitles: new Map([["t1", "<b>t</b>"]]),
      }),
    );
    const html = renderClientStatementHtml(s, {
      brandName: "MyFamily",
      greetingName: "<i>Ana</i>",
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>t</b>");
    expect(html).not.toContain("<i>Ana</i>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("sem itens cobrados mostra aviso no lugar das seções", () => {
    const base = input();
    const s = buildClientStatement({
      ...base,
      lines: [base.lines[4]],
      run: {
        ...base.run,
        projectAmountCents: 0,
        ticketAmountCents: 0,
        fixedFeesAmountCents: 0,
        totalAmountCents: 0,
      },
    });
    const html = renderClientStatementHtml(s, { brandName: "MyFamily" });
    expect(html).toContain("Nenhum serviço cobrado neste período.");
    expect(html).toContain("R$ 0,00");
  });
});
