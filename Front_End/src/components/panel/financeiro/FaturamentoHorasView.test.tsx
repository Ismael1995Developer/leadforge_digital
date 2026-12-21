// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { FaturamentoHorasView } from "./FaturamentoHorasView";

const API = "/api/painel/financeiro/faturamento-horas";
const fetchMock = vi.fn();

function json(body: unknown, status = 200) {
  return Promise.resolve({
    ok: status < 400,
    status,
    json: async () => body,
  });
}

const CARDS = {
  periodStartDate: "2026-10-01",
  periodEndDate: "2026-10-31",
  totalSeconds: 3600,
  billableSeconds: 3600,
  nonBillableSeconds: 0,
  excludedSeconds: 0,
  awaitingCloseSeconds: 0,
  toBillAmountCents: 0,
  draftAmountCents: 15000,
  finalizedAmountCents: 0,
  billedAmountCents: 0,
  draftRuns: 1,
  finalizedAwaitingInvoice: 0,
};

const RUN = {
  id: "run1",
  clientId: "c1",
  clientName: "Myfamily brasil",
  periodStartDate: "2026-09-30",
  periodEndDate: "2026-10-30",
  timezone: "America/Sao_Paulo",
  status: "DRAFT",
  origin: "MANUAL",
  invoiceId: null,
  createdById: null,
  createdAt: "2026-10-30T12:00:00.000Z",
  finalizedAt: null,
  invoicedAt: null,
  cancelledAt: null,
  cancelReason: null,
  lineCount: 1,
  projectSeconds: 3600,
  ticketSeconds: 0,
  nonBillableSeconds: 0,
  projectAmountCents: 15000,
  ticketAmountCents: 0,
  fixedFeesAmountCents: 0,
  totalAmountCents: 15000,
};

const NADA =
  "Nada a fechar neste período: 1 item(ns) já estão em outro fechamento (Rascunho de 30/09/2026 a 30/10/2026), que aparece na lista de fechamentos.";

/** Rotas comuns; `list` e `create` variam por teste. */
function route(handlers: {
  list: () => ReturnType<typeof json>;
  create?: () => ReturnType<typeof json>;
  cards?: typeof CARDS;
  report?: (url: string) => ReturnType<typeof json>;
}) {
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url === `${API}/resumo`)
      return json({
        cards: handlers.cards ?? CARDS,
        monthlyDraft: false,
        monthlyAutoInvoice: false,
        supported: true,
      });
    if (url === "/api/painel/clientes?all=1")
      return json({ clients: [{ id: "c1", companyName: "Myfamily brasil" }] });
    if (url.startsWith(`${API}/projetos`)) return json({ projects: [] });
    if (url.startsWith(`${API}/relatorios?`) && handlers.report)
      return handlers.report(url);
    if (url === API && method === "GET") return handlers.list();
    if (url === API && method === "POST" && handlers.create)
      return handlers.create();
    if (url === `${API}/previa`)
      return json({
        preview: {
          clientName: "Myfamily brasil",
          periodStartDate: "2026-09-30",
          periodEndDate: "2026-10-30",
          timezone: "America/Sao_Paulo",
          totals: {
            projectSeconds: 0,
            ticketSeconds: 0,
            nonBillableSeconds: 0,
            projectAmountCents: 0,
            ticketAmountCents: 0,
            fixedFeesAmountCents: 0,
            totalAmountCents: 0,
          },
          warnings: {
            excluded: [],
            alreadyBilledCount: 1,
            claimedRuns: [
              {
                id: "run1",
                status: "DRAFT",
                periodStartDate: "2026-09-30",
                periodEndDate: "2026-10-30",
                count: 1,
              },
            ],
          },
          lines: [],
        },
      });
    return json({ error: "não mockado" }, 404);
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("FaturamentoHorasView", () => {
  it("lista que falha mostra o erro e tenta de novo, nunca 'Nenhum fechamento'", async () => {
    let calls = 0;
    route({
      list: () =>
        ++calls === 1
          ? json({ error: "Lançamento não encontrado" }, 404)
          : json({ runs: [RUN] }),
    });
    render(<FaturamentoHorasView />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Lançamento não encontrado",
    );
    expect(screen.queryByText(/Nenhum fechamento/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Tentar de novo/ }));
    expect(
      await screen.findByText("Myfamily brasil", { selector: "td" }),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("cards dizem o mês e o valor em rascunho", async () => {
    route({ list: () => json({ runs: [] }) });
    render(<FaturamentoHorasView />);
    expect(
      await screen.findByText(
        /Indicadores do mês corrente \(01\/10\/2026 a 31\/10\/2026\)/,
      ),
    ).toBeVisible();
    expect(screen.getByText(/Em rascunho no mês \(1 rascunho/)).toBeVisible();
    expect(
      await screen.findByText("Nenhum fechamento neste espaço."),
    ).toBeVisible();
  });

  it("'Nada a fechar' mostra o motivo e o atalho para o fechamento que prende os itens", async () => {
    route({
      list: () => json({ runs: [RUN] }),
      create: () => json({ error: NADA }, 400),
    });
    render(<FaturamentoHorasView />);
    await screen.findByText("Myfamily brasil", { selector: "td" });
    await waitFor(() =>
      expect(screen.getAllByRole("option").length).toBeGreaterThan(1),
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "c1" } });
    fireEvent.click(screen.getByRole("button", { name: /Gerar rascunho/ }));

    expect(await screen.findByText(NADA)).toBeVisible();
    expect(
      await screen.findByRole("button", { name: "Abrir fechamento" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        /1 item\(ns\) em: Rascunho de 30\/09\/2026 a 30\/10\/2026/,
      ),
    ).toBeVisible();
  });

  it("'Fora da cobrança' clicável abre os chamados e projetos dessas horas, no período do card", async () => {
    const reportUrls: string[] = [];
    route({
      list: () => json({ runs: [] }),
      cards: { ...CARDS, excludedSeconds: 31 * 3600 + 52 * 60 },
      report: (url) => {
        reportUrls.push(url);
        return json({
          report: {
            periodStartDate: "2026-10-01",
            periodEndDate: "2026-10-31",
            timezone: "America/Sao_Paulo",
            canSeeCost: false,
            hours: {
              totalSeconds: 0,
              projectSeconds: 0,
              ticketSeconds: 0,
              billableSeconds: 0,
              nonBillableSeconds: 0,
              excludedSeconds: 31 * 3600 + 52 * 60,
              excluded: [],
              fixedPriceSeconds: 0,
            },
            finance: {},
            byUser: [],
            byProject: [],
            byTicket: [],
            byClient: [],
            estimateVsActual: [],
            excludedItems: [
              {
                kind: "TICKET",
                id: "tk1",
                label: "#101 Impressora",
                clientName: "Myfamily brasil",
                reason: "TICKET_NOT_CLOSED",
                seconds: 30 * 3600,
                count: 4,
              },
              {
                kind: "PROJECT",
                id: "pp1",
                label: "Site novo",
                clientName: null,
                reason: "BILLING_MODEL_UNSET",
                seconds: 3600 + 52 * 60,
                count: 1,
              },
            ],
          },
        });
      },
    });
    render(<FaturamentoHorasView />);

    const card = await screen.findByRole("button", {
      name: /Fora da cobrança \(revisar\)/,
    });
    expect(card).toHaveTextContent("31h52");
    fireEvent.click(card);

    // Gera sozinho, no mês do card, e abre na seção certa.
    const ticket = await screen.findByRole("link", { name: "#101 Impressora" });
    expect(ticket).toHaveAttribute("href", "/dashboard/tickets/tk1");
    expect(screen.getByRole("link", { name: "Site novo" })).toHaveAttribute(
      "href",
      "/dashboard/planejamentos/pp1",
    );
    expect(
      screen.getByText(/Chamado ainda não encerrado/, { selector: "td" }),
    ).toBeVisible();
    expect(reportUrls).toHaveLength(1);
    const q = new URL(reportUrls[0]!, "http://x").searchParams;
    expect(q.get("startDate")).toBe("2026-10-01");
    expect(q.get("endDate")).toBe("2026-10-31");
    expect(q.get("clientId")).toBeNull();
  });

  it("sem horas fora da cobrança, o card não é clicável", async () => {
    route({ list: () => json({ runs: [] }) });
    render(<FaturamentoHorasView />);
    expect(await screen.findByText("Fora da cobrança (revisar)")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Fora da cobrança/ }),
    ).toBeNull();
  });
});
