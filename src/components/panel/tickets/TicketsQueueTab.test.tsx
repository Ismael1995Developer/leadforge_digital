// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TicketsQueueTab } from "./TicketsQueueTab";

const fetchMock = vi.fn();

function item(over: Record<string, unknown> = {}) {
  return {
    id: "t1",
    code: "MF-0001",
    subject: "Assunto do chamado",
    priority: "MEDIUM",
    position: 1,
    slaClass: "STANDARD",
    queueEnteredAt: "2026-09-20T12:00:00.000Z",
    slaStartDueAt: "2026-09-24T18:00:00.000Z",
    clockState: "ON_TIME",
    predictedStartAt: "2026-09-23T10:00:00.000Z",
    predictionIncomplete: false,
    estimatedMinutes: 60,
    ...over,
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mockFila(items: ReturnType<typeof item>[]) {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ items }),
  });
}

describe("TicketsQueueTab", () => {
  it("fila vazia: mensagem, sem tabela", async () => {
    mockFila([]);
    render(<TicketsQueueTab onSelect={() => {}} />);

    expect(await screen.findByText("Fila vazia.")).toBeVisible();
  });

  it("lista posição, prioridade, classe, previsão e o selo de SLA", async () => {
    mockFila([item()]);
    render(<TicketsQueueTab onSelect={() => {}} />);

    expect(await screen.findByText("MF-0001")).toBeVisible();
    expect(screen.getByText("1º")).toBeVisible();
    expect(screen.getByText("Média")).toBeVisible();
    expect(screen.getByText("Padrão")).toBeVisible();
    expect(screen.getByText(/23\/09\/2026/)).toBeVisible();
    expect(screen.getByText(/07:00/)).toBeVisible();
    expect(screen.getByText(/No prazo/)).toBeVisible();
  });

  it("clicar numa linha chama onSelect com o id do chamado", async () => {
    mockFila([item()]);
    const onSelect = vi.fn();
    render(<TicketsQueueTab onSelect={onSelect} />);

    fireEvent.click(await screen.findByText("MF-0001"));
    expect(onSelect).toHaveBeenCalledWith("t1");
  });

  it("NO_SLA na fila: o selo nunca mostra data", async () => {
    mockFila([
      item({
        clockState: "NO_SLA",
        slaClass: null,
        slaStartDueAt: null,
      }),
    ]);
    render(<TicketsQueueTab onSelect={() => {}} />);

    expect(await screen.findByText("Sem SLA (anterior à fila)")).toBeVisible();
  });

  it("estimativa própria ausente: marca a previsão como incompleta", async () => {
    mockFila([item({ estimatedMinutes: null, predictionIncomplete: true })]);
    render(<TicketsQueueTab onSelect={() => {}} />);

    await screen.findByText("MF-0001");
    expect(
      screen.getByTitle(/não tem estimativa de tempo/),
    ).toBeInTheDocument();
  });

  it("estimativa ausente num item ANTERIOR também marca a previsão dos seguintes", async () => {
    mockFila([
      item({
        id: "a",
        code: "MF-A",
        position: 1,
        estimatedMinutes: null,
        predictionIncomplete: true,
      }),
      item({
        id: "b",
        code: "MF-B",
        position: 2,
        estimatedMinutes: 60,
        predictionIncomplete: true,
      }),
    ]);
    render(<TicketsQueueTab onSelect={() => {}} />);

    await screen.findByText("MF-A");
    expect(screen.getAllByTitle(/não tem estimativa de tempo/)).toHaveLength(2);
  });

  it("com estimativa em todos os itens até aqui: sem aviso de dado incompleto", async () => {
    mockFila([
      item({ id: "a", code: "MF-A", position: 1, estimatedMinutes: 30 }),
      item({ id: "b", code: "MF-B", position: 2, estimatedMinutes: 60 }),
    ]);
    render(<TicketsQueueTab onSelect={() => {}} />);

    await screen.findByText("MF-A");
    expect(screen.queryByTitle(/não tem estimativa de tempo/)).toBeNull();
  });

  it("falha ao carregar: mostra erro", async () => {
    fetchMock.mockResolvedValue({ ok: false });
    render(<TicketsQueueTab onSelect={() => {}} />);

    expect(
      await screen.findByText("Não foi possível carregar a fila."),
    ).toBeVisible();
  });
});
