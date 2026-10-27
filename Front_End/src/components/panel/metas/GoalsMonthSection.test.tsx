// @vitest-environment jsdom
/**
 * Dashboard › "Metas do mês" e Meu Dia › "Metas de hoje" (GOALS.6): a tela só
 * apresenta o que o lote devolve. Os casos numerados seguem o briefing.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { getSpace } from "@backend/lib/spaces/config";
import { MeuDia } from "../MeuDia";
import { GoalCard } from "./GoalCard";
import { GoalsMonthSection } from "./GoalsMonthSection";
import { GoalsToday } from "./GoalsToday";
import type { GoalsOverviewResponse } from "./useGoalsOverview";
import { overviewItem, revenueItem } from "./fixtures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const plain = (el: HTMLElement) => el.textContent?.replace(/ /g, " ") ?? "";

const overview = (
  goals: GoalsOverviewResponse["goals"],
  canManage = false,
): GoalsOverviewResponse => ({
  asOf: {
    todayKey: "2030-03-15",
    timeZone: "America/Sao_Paulo",
    year: 2030,
    month: 3,
  },
  goals,
  funnel: null,
  canManage,
});

describe("card de meta", () => {
  it("(1)(5)(6) meta, realizado, falta, projeção e ritmo de hoje", () => {
    render(<GoalCard item={revenueItem({ status: "ATTENTION" })} />);
    const card = screen.getByRole("article", {
      name: "Meta de Receita recebida",
    });
    const text = plain(card);
    expect(text).toContain("Meta necessária");
    expect(text).toContain("R$ 15.000");
    expect(text).toContain("R$ 9.800");
    expect(text).toContain("R$ 5.200");
    expect(text).toContain("R$ 13.900");
    expect(text).toContain("Hoje: R$ 742/dia útil");
  });

  it("(2) original × necessária, com a necessária em destaque", () => {
    render(<GoalCard item={revenueItem()} />);
    expect(plain(screen.getByRole("article"))).toContain(
      "Meta original: R$ 10.000 · Necessária para a anual: R$ 15.000",
    );
  });

  it("sem diferença, não repete a original", () => {
    render(<GoalCard item={overviewItem({ originalTarget: 15 })} />);
    expect(plain(screen.getByRole("article"))).not.toContain("Meta original");
  });

  it("(3) status com texto e ícone, não só cor", () => {
    render(<GoalCard item={overviewItem({ status: "OFF_TRACK" })} />);
    const badge = screen.getByText("Fora do ritmo");
    expect(badge.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("(4) barra acessível com marcador do ritmo esperado", () => {
    render(
      <GoalCard item={overviewItem({ percentBps: 4000, expectedBps: 5000 })} />,
    );
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "40");
    expect(bar.getAttribute("aria-valuetext")).toContain(
      "esperado até hoje 50%",
    );
    expect(screen.getByTestId("goal-pace-marker").style.left).toBe("50%");
  });

  it("(7) semana: meta, realizado e falta vindos da API", () => {
    render(<GoalCard item={overviewItem()} />);
    const week = screen.getByText("Esta semana").parentElement!;
    expect(plain(week)).toContain("Meta5");
    expect(plain(week)).toContain("Realizado1");
    expect(plain(week)).toContain("Falta4");
  });

  it("(8)(9) atingida e superada trocam o ritmo pela mensagem", () => {
    const { rerender } = render(
      <GoalCard
        item={overviewItem({ status: "ACHIEVED", percentBps: 10_000 })}
      />,
    );
    expect(screen.getByText("Meta atingida.")).toBeInTheDocument();
    rerender(
      <GoalCard
        item={overviewItem({ status: "EXCEEDED", percentBps: 12_000 })}
      />,
    );
    expect(screen.getByText("Meta superada em 20%.")).toBeInTheDocument();
    expect(screen.queryByText(/Hoje:/)).toBeNull();
  });

  it("(10)(11) dia não útil e sem dias restantes", () => {
    const { rerender } = render(
      <GoalCard
        item={overviewItem({
          requiredPerDay: {
            state: "FROM_NEXT_COUNTED_DAY",
            perDay: 2,
            perDayTenths: 20,
            days: 5,
            nextCountedDayKey: "2030-03-18",
          },
          today: {
            state: "NOT_A_COUNTED_DAY",
            nextCountedDayKey: "2030-03-18",
          },
        })}
      />,
    );
    expect(
      screen.getByText(/Ritmo a partir do próximo dia útil: 2/),
    ).toBeInTheDocument();
    rerender(
      <GoalCard
        item={overviewItem({
          requiredPerDay: { state: "NO_DAYS_LEFT", remaining: 9 },
          today: { state: "NO_DAYS_LEFT" },
        })}
      />,
    );
    expect(
      screen.getByText("Faltam 9 e não há dias úteis restantes neste mês."),
    ).toBeInTheDocument();
  });

  it("projeção ainda indisponível aparece como traço, sem inventar número", () => {
    render(
      <GoalCard
        item={overviewItem({
          forecast: {
            kind: "LINEAR",
            available: false,
            reason: "TOO_EARLY",
            minElapsedDays: 3,
          },
          gap: null,
          status: "START",
        })}
      />,
    );
    expect(
      screen.getByText("ainda sem base para projetar"),
    ).toBeInTheDocument();
  });
});

describe("seção do Dashboard", () => {
  it("(13) sem metas e sem permissão: nada", () => {
    const { container } = render(<GoalsMonthSection overview={overview([])} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("(13) ainda carregando ou falhou: nada", () => {
    const { container } = render(<GoalsMonthSection overview={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("(14) dono sem metas: só o atalho discreto para Configurações", () => {
    render(<GoalsMonthSection overview={overview([], true)} />);
    expect(screen.getByRole("link", { name: /Definir metas/ })).toHaveAttribute(
      "href",
      "/dashboard/configuracoes",
    );
    expect(screen.queryByText("Metas do mês")).toBeNull();
  });

  it("(15) colaborador com metas vê os cards e nenhum CTA administrativo", () => {
    render(<GoalsMonthSection overview={overview([overviewItem()], false)} />);
    expect(
      screen.getByRole("heading", { name: "Metas do mês" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Definir metas/ })).toBeNull();
  });

  it("várias metas: um card por meta, na ordem recebida", () => {
    render(
      <GoalsMonthSection
        overview={overview([revenueItem(), overviewItem()])}
      />,
    );
    const titles = screen
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    expect(titles).toEqual(["Receita recebida", "Vendas"]);
  });
});

describe("Meu Dia › Metas de hoje", () => {
  const meuDia = {
    stats: { ativas: 1, atrasadas: 0, hoje: 1, proximasAcoes: 0 },
    overdue: [],
    today: [
      {
        id: "t1",
        title: "Ligar para o cliente X",
        status: "TODO",
        priority: "HIGH",
        dueDate: null,
        clientName: null,
      },
    ],
    nextActions: [],
    radar: null,
  };

  function stubMeuDia() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => meuDia })),
    );
  }

  const leads = overviewItem({
    metric: "NEW_LEADS",
    label: "Novos leads",
    today: {
      state: "OPEN",
      target: 7,
      targetTenths: 70,
      done: 0,
      remaining: 7,
    },
  });

  it("(25)(26) o bloco aparece e as tarefas continuam", async () => {
    stubMeuDia();
    render(
      <MeuDia
        userName="Ana"
        space={getSpace("marketing")}
        goals={[leads]}
        embedded
      />,
    );
    await waitFor(() =>
      expect(screen.getByText("Ligar para o cliente X")).toBeInTheDocument(),
    );
    const region = screen.getByRole("region", { name: "Metas de hoje" });
    expect(region).toHaveTextContent("Hoje, para manter o ritmo:");
    expect(region).toHaveTextContent("gerar 7 novos leads");
  });

  it("(27) metas não viram tarefas: só leitura, nenhuma escrita", async () => {
    stubMeuDia();
    render(
      <MeuDia
        userName="Ana"
        space={getSpace("marketing")}
        goals={[overviewItem()]}
        embedded
      />,
    );
    await waitFor(() => screen.getByText("Ligar para o cliente X"));
    const calls = vi.mocked(fetch).mock.calls as unknown as [string, unknown][];
    expect(
      calls.every(
        ([url, init]) => String(url) === "/api/painel/meu-dia" && !init,
      ),
    ).toBe(true);
  });

  it("(28) metas de contagem não mostram R$", async () => {
    stubMeuDia();
    render(
      <MeuDia
        userName="Ana"
        space={getSpace("marketing")}
        goals={[leads]}
        embedded
      />,
    );
    await waitFor(() => screen.getByRole("region", { name: "Metas de hoje" }));
    expect(
      screen.getByRole("region", { name: "Metas de hoje" }),
    ).not.toHaveTextContent("R$");
  });

  it("sem metas, o bloco some", async () => {
    stubMeuDia();
    render(
      <MeuDia
        userName="Ana"
        space={getSpace("marketing")}
        goals={[]}
        embedded
      />,
    );
    await waitFor(() => screen.getByText("Ligar para o cliente X"));
    expect(screen.queryByRole("region", { name: "Metas de hoje" })).toBeNull();
  });

  it("meta atingida mostra a mensagem, não '0 hoje'", () => {
    render(
      <GoalsToday
        goals={[overviewItem({ status: "ACHIEVED", percentBps: 10_000 })]}
      />,
    );
    expect(screen.getByText("Meta atingida.")).toBeInTheDocument();
    expect(screen.queryByText(/\b0\b/)).toBeNull();
  });
});
