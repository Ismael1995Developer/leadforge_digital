// @vitest-environment jsdom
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
import { TicketHistoryTab } from "./TicketHistoryTab";
import type { TicketTimelineItem } from "@backend/lib/tickets/timeline";

const fetchMock = vi.fn();

function item(over: Partial<TicketTimelineItem>): TicketTimelineItem {
  return {
    id: over.id ?? Math.random().toString(36),
    occurredAt: "2026-09-10T12:00:00.000Z",
    type: "ticket.created",
    category: "STATUS",
    title: "Chamado aberto",
    description: null,
    actor: null,
    visibility: "REQUESTER_VISIBLE",
    source: "EVENT",
    details: [],
    ...over,
  };
}

const TEAM: TicketTimelineItem[] = [
  item({ id: "a", title: "Chamado aberto" }),
  item({
    id: "b",
    occurredAt: "2026-09-10T13:00:00.000Z",
    type: "time.logged",
    category: "TASK",
    title: "Horas registradas",
    actor: "Técnica Ana",
    visibility: "INTERNAL",
    details: [{ label: "Tempo", value: 5400, kind: "seconds" }],
  }),
  item({
    id: "c",
    occurredAt: "2026-09-10T14:00:00.000Z",
    type: "finance.billing_included",
    category: "FINANCE",
    title: "Horas incluídas em fechamento",
    visibility: "INTERNAL",
    details: [{ label: "Valor", value: 18000, kind: "money" }],
  }),
  item({
    id: "d",
    occurredAt: "2026-09-11T10:00:00.000Z",
    type: "closure.contested",
    category: "CLOSURE",
    title: "Solicitante contestou a solução",
    details: [
      { label: "Motivo", value: "<img src=x onerror=alert(1)>", kind: "text" },
    ],
  }),
];

function mockApi(opts: { canSeeFinance: boolean }) {
  fetchMock.mockImplementation((url: string) => {
    const requester = url.includes("view=requester");
    const body = requester
      ? {
          view: "requester",
          items: [item({ id: "r1", title: "Chamado aberto" })],
        }
      : { view: "team", canSeeFinance: opts.canSeeFinance, items: TEAM };
    return Promise.resolve({ ok: true, status: 200, json: async () => body });
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TicketHistoryTab", () => {
  it("timeline vertical com autor, detalhe formatado e marca de interno", async () => {
    mockApi({ canSeeFinance: true });
    render(<TicketHistoryTab ticketId="t1" />);
    const lista = await screen.findByRole("list", {
      name: "Histórico do chamado",
    });
    expect(within(lista).getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByText(/Técnica Ana/)).toBeInTheDocument();
    expect(screen.getByText("1h 30min")).toBeInTheDocument();
    expect(screen.getByText(/R\$\s?180,00/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/painel/tickets/t1/historico");
  });

  it("filtros por categoria", async () => {
    mockApi({ canSeeFinance: true });
    render(<TicketHistoryTab ticketId="t1" />);
    await screen.findByRole("list", { name: "Histórico do chamado" });
    fireEvent.click(screen.getByRole("tab", { name: "Encerramento" }));
    expect(
      screen.getByText("Solicitante contestou a solução"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Horas registradas")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Tasks" }));
    expect(screen.getByText("Horas registradas")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Comunicação" }));
    expect(
      screen.getByText("Nenhum registro nesta categoria."),
    ).toBeInTheDocument();
  });

  it("filtro Financeiro só aparece para quem vê Financeiro", async () => {
    mockApi({ canSeeFinance: false });
    render(<TicketHistoryTab ticketId="t1" />);
    await screen.findByRole("list", { name: "Histórico do chamado" });
    expect(
      screen.queryByRole("tab", { name: "Financeiro" }),
    ).not.toBeInTheDocument();
  });

  it("texto do solicitante é exibido como texto, nunca como HTML", async () => {
    mockApi({ canSeeFinance: false });
    const { container } = render(<TicketHistoryTab ticketId="t1" />);
    expect(
      await screen.findByText("<img src=x onerror=alert(1)>"),
    ).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  it("'Ver como o solicitante' pede a projeção do solicitante", async () => {
    mockApi({ canSeeFinance: true });
    render(<TicketHistoryTab ticketId="t1" />);
    await screen.findByRole("list", { name: "Histórico do chamado" });
    fireEvent.click(
      screen.getByRole("button", { name: "Ver como o solicitante" }),
    );
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/tickets/t1/historico?view=requester",
      ),
    );
    expect(await screen.findByText(/Pré-visualização/)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText("Horas registradas")).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("tab", { name: "Financeiro" }),
    ).not.toBeInTheDocument();
  });

  it("erro da API aparece, sem quebrar a tela", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ error: "Chamado não encontrado" }),
    });
    render(<TicketHistoryTab ticketId="t1" />);
    expect(
      await screen.findByText("Chamado não encontrado"),
    ).toBeInTheDocument();
  });

  it("link para o relatório imprimível do chamado", async () => {
    mockApi({ canSeeFinance: false });
    render(<TicketHistoryTab ticketId="t1" />);
    expect(screen.getByRole("link", { name: /Relatório/ })).toHaveAttribute(
      "href",
      "/dashboard/tickets/t1/relatorio",
    );
  });
});
