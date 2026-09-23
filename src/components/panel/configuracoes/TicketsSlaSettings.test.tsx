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
import { TicketsSlaSettings } from "./TicketsSlaSettings";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function response(
  settings = {
    slaUrgentBusinessDays: 1,
    slaStandardBusinessDays: 3,
    queueParallelism: 2,
  },
) {
  return { ok: true, json: async () => ({ settings }) };
}

describe("TicketsSlaSettings", () => {
  it("carrega a configuração pela API existente", async () => {
    fetchMock.mockResolvedValue(response());
    render(<TicketsSlaSettings />);

    expect(await screen.findByLabelText("Urgente (dias úteis)")).toHaveValue(1);
    expect(screen.getByLabelText("Padrão (dias úteis)")).toHaveValue(3);
    expect(screen.getByLabelText("Atendimentos simultâneos")).toHaveValue(2);
  });

  it("salva somente os três campos validados do contrato", async () => {
    fetchMock.mockResolvedValueOnce(response()).mockResolvedValueOnce(
      response({
        slaUrgentBusinessDays: 2,
        slaStandardBusinessDays: 5,
        queueParallelism: 4,
      }),
    );
    render(<TicketsSlaSettings />);
    await screen.findByLabelText("Urgente (dias úteis)");

    fireEvent.change(screen.getByLabelText("Urgente (dias úteis)"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText("Padrão (dias úteis)"), {
      target: { value: "5" },
    });
    fireEvent.change(screen.getByLabelText("Atendimentos simultâneos"), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenLastCalledWith("/api/painel/tickets/sla", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slaUrgentBusinessDays: 2,
        slaStandardBusinessDays: 5,
        queueParallelism: 4,
      }),
    });
    expect(await screen.findByText("Salvo!")).toBeVisible();
  });

  it("bloqueia valores fora dos limites antes da requisição", async () => {
    fetchMock.mockResolvedValue(response());
    render(<TicketsSlaSettings />);
    await screen.findByLabelText("Urgente (dias úteis)");

    fireEvent.change(screen.getByLabelText("Atendimentos simultâneos"), {
      target: { value: "0" },
    });

    expect(screen.getByRole("button", { name: "Salvar" })).toBeDisabled();
    expect(screen.getByText(/capacidade entre 1 e 50/)).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
