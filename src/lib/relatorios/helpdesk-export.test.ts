import { describe, expect, it } from "vitest";
import { helpdeskTable } from "./helpdesk-export";
import type {
  HelpdeskFinanceCards,
  HelpdeskFinanceDTO,
  HelpdeskOverviewDTO,
} from "./helpdesk-report";
import { summarizeRatings } from "./helpdesk-metrics";

const flat = (rows: unknown[][]) => rows.flat().map(String);

const FORMULAS = ['=HYPERLINK("http://x")', "+1+1", "-2+3", "@SUM(A1:A9)"];

function overview(
  finance: HelpdeskOverviewDTO["finance"],
): HelpdeskOverviewDTO {
  return {
    tickets: {
      created: 4,
      open: 1,
      inProgress: 1,
      resolved: 1,
      closed: 1,
      cancelled: 0,
    },
    outsideSla: 1,
    humanSeconds: 5400,
    ratings: { count: 0, average: null },
    finance,
  };
}

const CARDS: HelpdeskFinanceCards = {
  billableSeconds: 3600,
  nonBillableSeconds: 1800,
  excludedSeconds: 5400,
  excluded: [
    { reason: "NO_CLIENT", seconds: 3600, count: 1 },
    { reason: "TICKET_UNDECIDED", seconds: 1800, count: 1 },
  ],
  toBillAmountCents: 15000,
  finalizedAmountCents: 12000,
  billedAmountCents: 30000,
  laborCostCents: 9000,
  marginCents: 21000,
};

describe("helpdeskTable — injeção de fórmula (CSV/XLSX)", () => {
  it("neutraliza = + - @ em todo texto digitado por gente", () => {
    const table = helpdeskTable(
      {
        secao: "encerramentos",
        data: {
          summary: {
            accepted: 0,
            noResponse: 0,
            managerClosed: 0,
            contested: 4,
            managerConfirmedReopen: 0,
            contestPercent: 100,
          },
          contestations: FORMULAS.map((f, i) => ({
            ticketId: `t${i}`,
            protocol: f,
            subject: f,
            cycle: 1,
            respondedAt: "2026-09-10T10:00:00.000Z",
            reason: f,
            managerDecision: null,
          })),
        },
      },
      { canSeeCost: false },
    );
    const cells = flat(table);
    for (const f of FORMULAS) {
      expect(cells).not.toContain(f);
      expect(cells).toContain(`'${f}`);
    }
  });

  it("comentário de avaliação e nome de cliente também passam por safeCell", () => {
    const ratings = helpdeskTable(
      {
        secao: "avaliacoes",
        data: {
          summary: summarizeRatings([5]),
          withoutRating: 2,
          comments: [
            {
              ticketId: "t1",
              protocol: "MF-1",
              rating: 5,
              comment: "=cmd|' /C calc'!A0",
              at: "x",
            },
          ],
        },
      },
      { canSeeCost: false },
    );
    expect(flat(ratings)).toContain("'=cmd|' /C calc'!A0");

    const clients = helpdeskTable(
      {
        secao: "clientes",
        data: {
          rows: [
            {
              clientId: "c1",
              name: "@Cliente",
              created: 1,
              open: 1,
              closed: 0,
              outsideSla: 0,
              humanSeconds: 0,
              ratingCount: 0,
              ratingAverage: null,
            },
          ],
        },
      },
      { canSeeCost: false },
    );
    expect(flat(clients)).toContain("'@Cliente");
  });
});

describe("helpdeskTable — valores e custo", () => {
  it("visão geral sem Financeiro: nenhuma linha de valor", () => {
    const cells = flat(
      helpdeskTable(
        { secao: "geral", data: overview(null) },
        { canSeeCost: false },
      ),
    );
    expect(cells.some((c) => c.includes("R$"))).toBe(false);
    expect(cells).toContain("Não disponível"); // média sem avaliações não vira 0
  });

  it("horas fora da cobrança saem com o motivo, na visão geral e no financeiro", () => {
    const geral = flat(
      helpdeskTable(
        { secao: "geral", data: overview(CARDS) },
        { canSeeCost: false },
      ),
    );
    expect(geral).toContain("Horas fora da cobrança");
    expect(geral).toContain("  Sem cliente vinculado");
    expect(geral).toContain("  Chamado sem decisão de faturamento");

    const financeiro = flat(
      helpdeskTable(
        {
          secao: "financeiro",
          data: { cards: CARDS, canSeeCost: false, tickets: [], clients: [] },
        },
        { canSeeCost: false },
      ),
    );
    expect(financeiro).toContain("Horas fora da cobrança");
  });

  it("custo e margem só com permissão sensível", () => {
    const sem = flat(
      helpdeskTable(
        { secao: "geral", data: overview(CARDS) },
        { canSeeCost: false },
      ),
    );
    expect(sem).toContain("A faturar (R$)");
    expect(sem).not.toContain("Custo (R$)");
    expect(sem).not.toContain("Margem (R$)");

    const com = flat(
      helpdeskTable(
        { secao: "geral", data: overview(CARDS) },
        { canSeeCost: true },
      ),
    );
    expect(com).toContain("Custo (R$)");
    expect(com).toContain("Margem (R$)");
  });

  it("financeiro: exige canSeeCost no export E na seção carregada", () => {
    const data: HelpdeskFinanceDTO = {
      cards: CARDS,
      canSeeCost: false,
      tickets: [],
      clients: [],
    };
    expect(
      flat(helpdeskTable({ secao: "financeiro", data }, { canSeeCost: true })),
    ).not.toContain("Custo (R$)");
    expect(
      flat(
        helpdeskTable(
          { secao: "financeiro", data: { ...data, canSeeCost: true } },
          { canSeeCost: true },
        ),
      ),
    ).toContain("Custo (R$)");
  });

  it("clientes: colunas de valor só quando o servidor as mandou", () => {
    const row = {
      clientId: "c1",
      name: "Acme",
      created: 1,
      open: 0,
      closed: 1,
      outsideSla: 0,
      humanSeconds: 3600,
      ratingCount: 0,
      ratingAverage: null,
    };
    expect(
      flat(
        helpdeskTable(
          { secao: "clientes", data: { rows: [row] } },
          { canSeeCost: false },
        ),
      ),
    ).not.toContain("A faturar (R$)");
    expect(
      flat(
        helpdeskTable(
          {
            secao: "clientes",
            data: {
              rows: [
                {
                  ...row,
                  toBillAmountCents: 100,
                  finalizedAmountCents: 0,
                  billedAmountCents: 0,
                },
              ],
            },
          },
          { canSeeCost: false },
        ),
      ),
    ).toContain("A faturar (R$)");
  });
});
