// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { DistribuicaoModal } from "./DistribuicaoModal";

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("DistribuicaoModal", () => {
  it("com permissão: abre o resumo com os sócios", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        lucroMes: 1000,
        lucroAcumulado: 2500,
        saldoCaixa: 3000,
        socios: [{ nome: "Sócio A", percent: 50 }],
        year: 2026,
        month: 9,
      }),
    });
    render(<DistribuicaoModal onClose={vi.fn()} onDone={vi.fn()} />);
    expect(await screen.findByText(/Sócio A · 50%/)).toBeInTheDocument();
    expect(screen.queryByText(/Sem permissão/)).not.toBeInTheDocument();
  });

  it("sem permissão: mensagem clara de permissão, não erro genérico", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({
        error:
          "Salários, pró-labore e distribuição de lucro são restritos ao responsável pela conta e a quem ele liberar.",
      }),
    });
    render(<DistribuicaoModal onClose={vi.fn()} onDone={vi.fn()} />);
    expect(await screen.findByText("Sem permissão")).toBeInTheDocument();
    expect(screen.getByText(/a quem ele liberar/)).toBeInTheDocument();
    expect(
      screen.queryByText("Não foi possível carregar o resumo."),
    ).not.toBeInTheDocument();
  });

  it("outro erro mostra a mensagem do servidor", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: "Erro interno" }),
    });
    render(<DistribuicaoModal onClose={vi.fn()} onDone={vi.fn()} />);
    expect(await screen.findByText("Erro interno")).toBeInTheDocument();
  });
});
