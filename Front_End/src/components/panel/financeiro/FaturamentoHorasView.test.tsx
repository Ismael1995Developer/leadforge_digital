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
}) {
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url === `${API}/resumo`)
      return json({
        cards: CARDS,
        monthlyDraft: false,
        monthlyAutoInvoice: false,
        supported: true,
      });
    if (url === "/api/painel/clientes?all=1")
      return json({ clients: [{ id: "c1", companyName: "Myfamily brasil" }] });
    if (url.startsWith(`${API}/projetos`)) return json({ projects: [] });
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
});
