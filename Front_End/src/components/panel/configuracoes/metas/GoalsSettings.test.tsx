// @vitest-environment jsdom
/**
 * Configurações › Metas (GOALS.4) — a tela só apresenta o que a API devolve.
 * O `fetch` é um roteador com as respostas no formato real das rotas de
 * `/api/painel/configuracoes/metas`. Os casos numerados seguem o briefing.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { GoalProgressDTO } from "@backend/lib/goals/progress";
import type { GoalDTO, GoalWithMonthsDTO } from "@backend/lib/goals/types";
import { GoalsSettings } from "./GoalsSettings";
import { STALE_MESSAGE } from "./GoalDialogs";

const METRICS = [
  {
    metric: "REVENUE_RECEIVED",
    label: "Receita recebida",
    unit: "CENTS",
    dayType: "BUSINESS",
  },
  {
    metric: "SALES_COUNT",
    label: "Vendas",
    unit: "COUNT",
    dayType: "BUSINESS",
  },
  {
    metric: "NEW_LEADS",
    label: "Novos leads",
    unit: "COUNT",
    dayType: "CALENDAR",
  },
  {
    metric: "PROPOSALS_SENT",
    label: "Propostas enviadas",
    unit: "COUNT",
    dayType: "BUSINESS",
  },
];

function goal(over: Partial<GoalDTO> = {}): GoalDTO {
  return {
    id: "g-receita",
    year: 2030,
    metric: "REVENUE_RECEIVED",
    label: "Receita recebida",
    unit: "CENTS",
    annualTarget: 12_000_000,
    distribution: "UNIFORM",
    version: 1,
    archivedAt: null,
    createdById: "u1",
    createdAt: "2030-01-02T12:00:00.000Z",
    updatedAt: "2030-01-02T12:00:00.000Z",
    ...over,
  };
}

function withMonths(g: GoalDTO, lockedUntil: number, closed: number[] = []) {
  const target = Math.floor(g.annualTarget / 12);
  const result: GoalWithMonthsDTO = {
    ...g,
    months: Array.from({ length: 12 }, (_, i) => ({
      month: i + 1,
      weightBps: i < 4 ? 834 : 833,
      target,
      requiredTarget: null,
      realizedAtClose: null,
      closedAt: closed.includes(i + 1) ? "2030-02-01T03:00:00.000Z" : null,
      locked: i + 1 <= lockedUntil || closed.includes(i + 1),
    })),
  };
  return result;
}

/** Outubro/2030 em andamento — os números do exemplo do briefing. */
function progress(
  g: GoalDTO,
  over: Partial<GoalProgressDTO["month"]> = {},
): GoalProgressDTO {
  return {
    goal: {
      id: g.id,
      year: g.year,
      metric: g.metric,
      label: g.label,
      unit: g.unit,
      annualTarget: g.annualTarget,
      distribution: g.distribution,
      version: g.version,
    },
    asOf: {
      todayKey: "2030-10-15",
      timeZone: "America/Sao_Paulo",
      yearState: "IN_PROGRESS",
    },
    month: {
      month: 10,
      originalTarget: 1_000_000,
      requiredTarget: 1_440_000,
      realized: 520_000,
      remaining: 920_000,
      percentBps: 3611,
      forecast: {
        kind: "LINEAR",
        available: true,
        value: 1_300_000,
        pacePerDay: 47_273,
        pacePerDayTenths: 472_727,
        exact: { numerator: 1, denominator: 1 },
      },
      gap: -140_000,
      status: "ATTENTION",
      requiredPerDay: {
        state: "OPEN",
        perDay: 76_667,
        perDayTenths: 766_667,
        days: 12,
      },
      today: {
        state: "OPEN",
        target: 76_667,
        targetTenths: 766_667,
        done: 0,
        remaining: 76_667,
      },
      week: {
        state: "OPEN",
        target: 383_334,
        targetTenths: 3_833_334,
        realized: 100_000,
        remaining: 283_334,
        forecast: {
          kind: "LINEAR",
          available: false,
          reason: "TOO_EARLY",
          minElapsedDays: 3,
        },
        status: "START",
      },
      days: {
        dayType: "BUSINESS",
        totalDays: 22,
        elapsedDays: 11,
        remainingDaysIncludingToday: 12,
      },
      source: "LIVE",
      liveRealized: null,
      ...over,
    },
    year: {
      annualTarget: g.annualTarget,
      realizedPreviousMonths: 5_720_000,
      realizedThroughMonth: 6_240_000,
      remaining: 5_760_000,
      percentBps: 5200,
      remainingMonths: 3,
      snapshotMonths: [],
      status: null,
    },
  };
}

interface Reply {
  status?: number;
  body: unknown;
}
type Route = {
  method: string;
  match: RegExp;
  reply: (url: string, init?: RequestInit) => Reply;
};

const fetchMock = vi.fn();
let routes: Route[] = [];
const calls = (method: string, match: RegExp) =>
  fetchMock.mock.calls.filter(
    ([url, init]) =>
      ((init as RequestInit | undefined)?.method ?? "GET") === method &&
      match.test(String(url)),
  );

function serve(goals: GoalDTO[], extra: Route[] = []) {
  routes = [
    ...extra,
    {
      method: "GET",
      match: /\/metas\?includeArchived=true$/,
      reply: () => ({
        body: {
          goals,
          metrics: METRICS,
          currentYear: 2030,
          timeZone: "America/Sao_Paulo",
        },
      }),
    },
    {
      method: "GET",
      match: /\/metas\/([^/]+)\/progresso$/,
      reply: (url) => {
        const id = /\/metas\/([^/]+)\/progresso$/.exec(url)?.[1];
        const g = goals.find((x) => x.id === id) ?? goals[0];
        return { body: { progress: progress(g) } };
      },
    },
    {
      method: "GET",
      match: /\/metas\/([^/?]+)$/,
      reply: (url) => {
        const id = /\/metas\/([^/?]+)$/.exec(url)?.[1];
        const g = goals.find((x) => x.id === id) ?? goals[0];
        return { body: { goal: withMonths(g, 9, [3]) } };
      },
    },
  ];
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const route = routes.find((r) => r.method === method && r.match.test(url));
    if (!route) {
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: "não simulado" }),
      };
    }
    const { status = 200, body } = route.reply(url, init);
    return { ok: status < 400, status, json: async () => body };
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = async (label: string) =>
  (await screen.findByRole("heading", { name: label })).closest(
    "li",
  ) as HTMLElement;

describe("lista", () => {
  it("(1) lista vazia: convida a criar a primeira meta do ano corrente", async () => {
    serve([]);
    render(<GoalsSettings />);
    expect(await screen.findByText(/Nenhuma meta para 2030/)).toBeVisible();
    expect(screen.getByLabelText("Ano")).toHaveValue("2030");
    expect(screen.getByRole("button", { name: /Nova meta/ })).toBeEnabled();
  });

  it("(17)(18)(5) progresso da API, formatado: meta, realizado, %, necessária, projeção e status", async () => {
    serve([goal()]);
    render(<GoalsSettings />);
    const item = await card("Receita recebida");
    await waitFor(() => expect(within(item).getByText("52%")).toBeVisible());
    expect(within(item).getByText("R$ 120.000")).toBeVisible();
    expect(within(item).getByText("R$ 62.400")).toBeVisible();
    expect(within(item).getByText("R$ 14.400")).toBeVisible();
    expect(within(item).getByText("R$ 13.000")).toBeVisible();
    expect(within(item).getByText("Atenção")).toBeVisible();
  });

  it("(7) contagem formatada como inteiro e ritmo em décimos", async () => {
    const vendas = goal({
      id: "g-vendas",
      metric: "SALES_COUNT",
      label: "Vendas",
      unit: "COUNT",
      annualTarget: 1_200,
    });
    serve(
      [vendas],
      [
        {
          method: "GET",
          match: /\/progresso$/,
          reply: () => ({
            body: {
              progress: progress(vendas, {
                requiredPerDay: {
                  state: "OPEN",
                  perDay: 1,
                  perDayTenths: 5,
                  days: 12,
                },
              }),
            },
          }),
        },
      ],
    );
    render(<GoalsSettings />);
    const item = await card("Vendas");
    expect(within(item).getByText("1.200")).toBeVisible();
    fireEvent.click(within(item).getByRole("button", { name: "Ver detalhes" }));
    expect(await within(item).findByText(/0,5 por dia útil/)).toBeVisible();
  });
});

describe("criar", () => {
  it("(2)(5) cria com a prévia dos 12 meses e o corpo certo; abre a meta criada", async () => {
    const created = goal({ id: "g-nova" });
    serve(
      [],
      [
        {
          method: "POST",
          match: /\/metas$/,
          reply: () => {
            serve([created]);
            return { status: 201, body: { goal: created } };
          },
        },
      ],
    );
    render(<GoalsSettings />);
    fireEvent.click(await screen.findByRole("button", { name: /Nova meta/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Meta anual/), {
      target: { value: "12000000" },
    });
    expect(within(dialog).getByLabelText(/Meta anual/)).toHaveValue(
      "120.000,00",
    );
    expect(within(dialog).getByText(/Prévia dos 12 meses/)).toBeVisible();
    expect(within(dialog).getAllByText("R$ 10.000")).toHaveLength(12);
    fireEvent.click(within(dialog).getByRole("button", { name: "Criar meta" }));

    await waitFor(() => expect(calls("POST", /\/metas$/)).toHaveLength(1));
    expect(JSON.parse(String(calls("POST", /\/metas$/)[0][1].body))).toEqual({
      year: 2030,
      metric: "REVENUE_RECEIVED",
      annualTarget: 12_000_000,
    });
    expect(await screen.findByText("Meta criada.")).toBeVisible();
    const item = await card("Receita recebida");
    // A meta criada já abre com os 12 meses gravados.
    expect(
      await within(item).findByLabelText("Metas mensais de 2030"),
    ).toBeVisible();
  });

  it("(6) horas: aceita h:mm e envia minutos", async () => {
    serve(
      [],
      [
        {
          method: "POST",
          match: /\/metas$/,
          reply: () => ({
            status: 201,
            body: { goal: goal({ metric: "SALES_COUNT" }) },
          }),
        },
      ],
    );
    // Espaço com horas: só as métricas de horas.
    routes = routes.map((r) =>
      r.match.source.includes("includeArchived")
        ? {
            ...r,
            reply: () => ({
              body: {
                goals: [],
                metrics: [
                  {
                    metric: "HOURS_BILLABLE",
                    label: "Horas faturáveis",
                    unit: "MINUTES",
                    dayType: "BUSINESS",
                  },
                  {
                    metric: "BILLABLE_VALUE",
                    label: "Valor faturável",
                    unit: "CENTS",
                    dayType: "BUSINESS",
                  },
                ],
                currentYear: 2030,
                timeZone: "America/Sao_Paulo",
              },
            }),
          }
        : r,
    );
    render(<GoalsSettings />);
    fireEvent.click(await screen.findByRole("button", { name: /Nova meta/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Métrica")).toHaveValue(
      "HOURS_BILLABLE",
    );
    fireEvent.change(within(dialog).getByLabelText(/Meta anual/), {
      target: { value: "1926:30" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Criar meta" }));
    await waitFor(() => expect(calls("POST", /\/metas$/)).toHaveLength(1));
    expect(
      JSON.parse(String(calls("POST", /\/metas$/)[0][1].body)),
    ).toMatchObject({
      metric: "HOURS_BILLABLE",
      annualTarget: 1926 * 60 + 30,
    });
  });

  it("(3) métrica que já tem meta no ano não é oferecida; duplicata recusada pelo servidor aparece", async () => {
    serve(
      [goal()],
      [
        {
          method: "POST",
          match: /\/metas$/,
          reply: () => ({
            status: 409,
            body: {
              error:
                "Já existe meta desta métrica para este ano neste espaço (inclusive arquivada).",
            },
          }),
        },
      ],
    );
    render(<GoalsSettings />);
    fireEvent.click(await screen.findByRole("button", { name: /Nova meta/ }));
    const dialog = await screen.findByRole("dialog");
    const options = within(dialog)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).not.toContain("Receita recebida");
    expect(options).toContain("Vendas");
    fireEvent.change(within(dialog).getByLabelText(/Meta anual/), {
      target: { value: "120" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Criar meta" }));
    expect(
      await within(dialog).findByText(/Já existe meta desta métrica/),
    ).toBeVisible();
  });

  it("(4) valor inválido não chega ao servidor", async () => {
    serve([]);
    render(<GoalsSettings />);
    fireEvent.click(await screen.findByRole("button", { name: /Nova meta/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Métrica"), {
      target: { value: "SALES_COUNT" },
    });
    fireEvent.change(within(dialog).getByLabelText(/Meta anual/), {
      target: { value: "1,5" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Criar meta" }));
    expect(await within(dialog).findByText(/número inteiro/)).toBeVisible();
    expect(calls("POST", /\/metas$/)).toHaveLength(0);
  });

  it("(8) ano encerrado: somente leitura, sem criar, editar nem arquivar", async () => {
    serve(
      [goal({ id: "g-2029", year: 2029 })],
      [
        {
          method: "GET",
          match: /\/progresso$/,
          reply: () => {
            const p = progress(goal({ id: "g-2029", year: 2029 }), {
              month: 12,
              status: "NOT_ACHIEVED",
            });
            p.asOf.yearState = "ENDED";
            p.year.status = "NOT_ACHIEVED";
            return { body: { progress: p } };
          },
        },
      ],
    );
    render(<GoalsSettings />);
    fireEvent.change(await screen.findByLabelText("Ano"), {
      target: { value: "2029" },
    });
    expect(
      await screen.findByText("Ano encerrado: somente leitura."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /Nova meta/ })).toBeDisabled();
    const item = await card("Receita recebida");
    expect(await within(item).findByText("Não atingida")).toBeVisible();
    expect(within(item).queryByRole("button", { name: /Editar/ })).toBeNull();
    expect(within(item).queryByRole("button", { name: /Arquivar/ })).toBeNull();
    expect(
      within(item).getByRole("button", { name: /Ver histórico/ }),
    ).toBeVisible();
  });
});

describe("detalhes do mês e dos 12 meses", () => {
  it("(9)(10)(11) mês atual com original × necessária; meses encerrado, fechado, atual e futuro", async () => {
    serve([goal()]);
    render(<GoalsSettings />);
    const item = await card("Receita recebida");
    await waitFor(() => expect(within(item).getByText("52%")).toBeVisible());
    fireEvent.click(within(item).getByRole("button", { name: "Ver detalhes" }));

    expect(await within(item).findByText("Meta original de out")).toBeVisible();
    expect(
      within(item).getByText("Necessária para atingir a anual"),
    ).toBeVisible();
    expect(
      within(item).getByText(/A meta original é o plano do mês/),
    ).toBeVisible();
    expect(
      within(item).getByText(/por dia útil · 12 dias restantes/),
    ).toBeVisible();
    expect(within(item).getByText(/Meta de hoje/)).toBeVisible();
    expect(within(item).getByText(/Meta da semana/)).toBeVisible();

    const grid = await within(item).findByLabelText("Metas mensais de 2030");
    const tiles = within(grid).getAllByRole("listitem");
    expect(tiles).toHaveLength(12);
    expect(within(tiles[0]).getByText("Encerrado")).toBeVisible();
    expect(within(tiles[2]).getByText("Fechado")).toBeVisible();
    expect(within(tiles[9]).getByText("Atual")).toBeVisible();
    expect(within(tiles[11]).getByText("Futuro")).toBeVisible();
    // Os valores são os GoalMonth.target gravados, não recalculados.
    expect(within(tiles[0]).getByText("R$ 10.000")).toBeVisible();
  });
});

describe("editar", () => {
  it("(12) edita só a meta anual, com a versão atual", async () => {
    serve(
      [goal()],
      [
        {
          method: "PATCH",
          match: /\/metas\/g-receita$/,
          reply: () => ({
            body: { goal: withMonths(goal({ version: 2 }), 9) },
          }),
        },
      ],
    );
    render(<GoalsSettings />);
    const item = await card("Receita recebida");
    fireEvent.click(
      within(item).getByRole("button", { name: /Editar meta anual/ }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText(
        /Os meses encerrados não serão alterados/,
      ),
    ).toBeVisible();
    const input = within(dialog).getByLabelText(/Meta anual/);
    expect(input).toHaveValue("120.000,00");
    fireEvent.change(input, { target: { value: "15000000" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Salvar meta anual" }),
    );
    await waitFor(() => expect(calls("PATCH", /g-receita$/)).toHaveLength(1));
    expect(JSON.parse(String(calls("PATCH", /g-receita$/)[0][1].body))).toEqual(
      {
        version: 1,
        annualTarget: 15_000_000,
      },
    );
    expect(await screen.findByText("Meta anual atualizada.")).toBeVisible();
  });

  it("(13) 409 com versão nova: mensagem de outra sessão e recarrega", async () => {
    let version = 1;
    serve(
      [goal()],
      [
        {
          method: "PATCH",
          match: /\/metas\/g-receita$/,
          reply: () => {
            version = 2;
            return {
              status: 409,
              body: { error: "Esta meta foi alterada por outra pessoa." },
            };
          },
        },
        {
          method: "GET",
          match: /\/metas\/g-receita$/,
          reply: () => ({ body: { goal: withMonths(goal({ version }), 9) } }),
        },
      ],
    );
    render(<GoalsSettings />);
    const item = await card("Receita recebida");
    fireEvent.click(
      within(item).getByRole("button", { name: /Editar meta anual/ }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Meta anual/), {
      target: { value: "15000000" },
    });
    const listCalls = calls("GET", /includeArchived/).length;
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Salvar meta anual" }),
    );
    expect(await within(dialog).findByText(STALE_MESSAGE)).toBeVisible();
    await waitFor(() =>
      expect(calls("GET", /includeArchived/).length).toBeGreaterThan(listCalls),
    );
  });

  it("409 sem mudança de versão (abaixo dos meses encerrados): mostra o erro do servidor", async () => {
    serve(
      [goal()],
      [
        {
          method: "PATCH",
          match: /\/metas\/g-receita$/,
          reply: () => ({
            status: 409,
            body: {
              error: "A meta anual não pode ficar abaixo de R$ 90.000,00.",
            },
          }),
        },
      ],
    );
    render(<GoalsSettings />);
    const item = await card("Receita recebida");
    fireEvent.click(
      within(item).getByRole("button", { name: /Editar meta anual/ }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Meta anual/), {
      target: { value: "100" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Salvar meta anual" }),
    );
    expect(
      await within(dialog).findByText(/não pode ficar abaixo de/),
    ).toBeVisible();
    expect(within(dialog).queryByText(STALE_MESSAGE)).toBeNull();
  });
});

describe("histórico e arquivamento", () => {
  it("(14) histórico com data, autor, tipo, antes → depois e motivo — sem ids", async () => {
    serve(
      [goal()],
      [
        {
          method: "GET",
          match: /\/historico$/,
          reply: () => ({
            body: {
              revisions: [
                {
                  id: "rev-1",
                  kind: "CREATED",
                  changes: {
                    fields: [
                      { field: "annualTarget", from: null, to: 12_000_000 },
                    ],
                  },
                  reason: null,
                  changedById: "user-interno-1",
                  changedByName: "Ana Dona",
                  changedAt: "2030-01-02T15:00:00.000Z",
                },
                {
                  id: "rev-2",
                  kind: "TARGET_CHANGED",
                  changes: {
                    fields: [
                      {
                        field: "annualTarget",
                        from: 12_000_000,
                        to: 15_000_000,
                      },
                    ],
                    months: [{ month: 11, from: 1_000_000, to: 2_500_000 }],
                    lockedMonths: [1, 2],
                  },
                  reason: "Revisão do plano",
                  changedById: "user-interno-1",
                  changedByName: "Ana Dona",
                  changedAt: "2030-10-23T18:30:00.000Z",
                },
              ],
            },
          }),
        },
      ],
    );
    render(<GoalsSettings />);
    const item = await card("Receita recebida");
    fireEvent.click(
      within(item).getByRole("button", { name: /Ver histórico/ }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText("Meta anual alterada"),
    ).toBeVisible();
    expect(within(dialog).getByText("R$ 120.000 → R$ 150.000")).toBeVisible();
    expect(within(dialog).getByText("Motivo: Revisão do plano")).toBeVisible();
    expect(
      within(dialog).getByText(/23\/10\/2030.*15:30.*Ana Dona/),
    ).toBeVisible();
    expect(within(dialog).getByText("Meta criada")).toBeVisible();
    expect(dialog.textContent).not.toMatch(/rev-1|user-interno/);
  });

  it("(15)(16) arquiva com confirmação; some da lista ativa e volta com 'Mostrar arquivadas', só leitura", async () => {
    const archived = goal({
      archivedAt: "2030-10-23T18:00:00.000Z",
      version: 2,
    });
    serve(
      [goal()],
      [
        {
          method: "POST",
          match: /\/arquivar$/,
          reply: () => {
            serve([archived]);
            return { body: { goal: withMonths(archived, 9) } };
          },
        },
      ],
    );
    render(<GoalsSettings />);
    const item = await card("Receita recebida");
    fireEvent.click(within(item).getByRole("button", { name: /Arquivar/ }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(
        /não poderá ser recriada para esta mesma métrica e ano/,
      ),
    ).toBeVisible();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Arquivar meta" }),
    );
    await waitFor(() => expect(calls("POST", /\/arquivar$/)).toHaveLength(1));
    expect(JSON.parse(String(calls("POST", /\/arquivar$/)[0][1].body))).toEqual(
      {
        version: 1,
      },
    );
    expect(await screen.findByText(/Nenhuma meta para 2030/)).toBeVisible();

    fireEvent.click(screen.getByLabelText("Mostrar arquivadas"));
    const restored = await card("Receita recebida");
    expect(within(restored).getByText("Arquivada")).toBeVisible();
    expect(
      within(restored).queryByRole("button", { name: /Editar/ }),
    ).toBeNull();
    expect(
      within(restored).queryByRole("button", { name: /Arquivar$/ }),
    ).toBeNull();
    // Arquivada não tem acompanhamento: a tela nem pede o progresso.
    expect(calls("GET", /g-receita\/progresso$/).length).toBe(1);
  });
});

describe("acesso", () => {
  it("(20) sem acesso: a tela mostra o erro da API e nada mais", async () => {
    routes = [
      {
        method: "GET",
        match: /includeArchived/,
        reply: () => ({ status: 403, body: { error: "Acesso negado." } }),
      },
    ];
    render(<GoalsSettings />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Acesso negado.",
    );
    expect(screen.queryByRole("button", { name: /Nova meta/ })).toBeNull();
  });
});
