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

vi.mock("./TicketsReportView", () => ({
  TicketsReportView: ({ clientId }: { clientId?: string }) => (
    <div data-testid="tickets-view">{clientId ?? "todos"}</div>
  ),
}));

import { HelpdeskReportView } from "./HelpdeskReportView";
import type { ReportFiltersState } from "./ReportFiltersBar";

const FILTERS = {
  from: "2026-09-01",
  to: "2026-09-30",
  userId: "",
  projectPlanId: "",
} as ReportFiltersState;
const XSS = '<img src=x onerror="alert(1)">';

const fetchMock = vi.fn();

function json(body: unknown) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: async () => body,
    headers: new Headers(),
  });
}

const SECTIONS: Record<string, unknown> = {
  geral: {
    tickets: {
      created: 3,
      open: 1,
      inProgress: 1,
      resolved: 0,
      closed: 1,
      cancelled: 0,
    },
    outsideSla: 1,
    humanSeconds: 5400,
    ratings: { count: 0, average: null },
    finance: null,
  },
  encerramentos: {
    summary: {
      accepted: 0,
      noResponse: 2,
      managerClosed: 0,
      contested: 1,
      managerConfirmedReopen: 0,
      contestPercent: 100,
    },
    contestations: [
      {
        ticketId: "t1",
        protocol: "MF-1",
        subject: "x",
        cycle: 1,
        respondedAt: "2026-09-10T10:00:00.000Z",
        reason: XSS,
        managerDecision: null,
      },
    ],
  },
  clientes: {
    rows: [
      {
        clientId: "c1",
        name: "Acme",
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
  responsaveis: {
    rows: [
      {
        userId: "u1",
        name: "Ana",
        assigned: 2,
        open: 1,
        closed: 1,
        tasksCompleted: 1,
        humanSeconds: 3600,
      },
    ],
  },
};

function api(canSeeFinance: boolean) {
  fetchMock.mockImplementation((url: string) => {
    const secao = new URL(url, "http://x").searchParams.get("secao") ?? "geral";
    return json({
      report: {
        secao,
        data: SECTIONS[secao],
        canSeeFinance,
        canSeeCost: false,
      },
    });
  });
}

const lastUrl = () => String(fetchMock.mock.calls.at(-1)?.[0]);

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("HelpdeskReportView", () => {
  it("sem Financeiro: subaba de valores oculta e nenhum R$ na visão geral", async () => {
    api(false);
    render(<HelpdeskReportView filters={FILTERS} onFiltersChange={vi.fn()} />);
    expect(await screen.findByText("Fora do SLA")).toBeVisible();
    expect(
      screen.queryByRole("tab", { name: "Horas e Financeiro" }),
    ).toBeNull();
    expect(screen.queryByText(/R\$/)).toBeNull();
    expect(screen.getByRole("link", { name: "CSV" })).toHaveAttribute(
      "href",
      expect.stringContaining(
        "/api/painel/relatorios/helpdesk/exportar?from=2026-09-01&to=2026-09-30&secao=geral&formato=csv",
      ),
    );
  });

  it("com Financeiro: a subaba aparece", async () => {
    api(true);
    render(<HelpdeskReportView filters={FILTERS} onFiltersChange={vi.fn()} />);
    expect(
      await screen.findByRole("tab", { name: "Horas e Financeiro" }),
    ).toBeVisible();
  });

  it("motivo de contestação é renderizado como texto, nunca como HTML", async () => {
    api(false);
    const { container } = render(
      <HelpdeskReportView filters={FILTERS} onFiltersChange={vi.fn()} />,
    );
    await screen.findByText("Fora do SLA");
    fireEvent.click(screen.getByRole("tab", { name: "Encerramentos" }));
    expect(await screen.findByText(XSS)).toBeVisible();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Encerrados sem resposta")).toBeVisible();
  });

  it("drill-down por Cliente filtra a visão geral e a lista de chamados", async () => {
    api(false);
    render(<HelpdeskReportView filters={FILTERS} onFiltersChange={vi.fn()} />);
    await screen.findByText("Fora do SLA");
    fireEvent.click(screen.getByRole("tab", { name: "Clientes" }));
    fireEvent.click(await screen.findByRole("button", { name: "Acme" }));
    await waitFor(() => expect(lastUrl()).toContain("clientId=c1&secao=geral"));
    expect(await screen.findByText("Cliente: Acme")).toBeVisible();
    expect(screen.getByTestId("tickets-view")).toHaveTextContent("c1");

    fireEvent.click(
      screen.getByRole("button", { name: "Remover filtro de cliente" }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("tickets-view")).toHaveTextContent("todos"),
    );
  });

  it("drill-down por responsável aplica o filtro global de colaborador", async () => {
    api(false);
    const onChange = vi.fn();
    render(<HelpdeskReportView filters={FILTERS} onFiltersChange={onChange} />);
    await screen.findByText("Fora do SLA");
    fireEvent.click(screen.getByRole("tab", { name: "Responsáveis" }));
    const ana = await screen.findByRole("button", { name: "Ana" });
    expect(screen.getByText(/não é ranking/)).toBeVisible();
    fireEvent.click(ana);
    expect(onChange).toHaveBeenCalledWith({ ...FILTERS, userId: "u1" });
  });
});
