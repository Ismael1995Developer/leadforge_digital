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
import { NovoProjetoModal } from "./NovoProjetoModal";

const OPTIONS = {
  planning: {
    defaultMinutes: 120,
    maxMinutes: 300,
    presetMinutes: [120, 180, 240, 300],
  },
  betaReserve: { defaultMinutes: 120, presetMinutes: [60, 120, 180, 240] },
};

const fetchMock = vi.fn();

function respond(body: unknown, ok = true) {
  return Promise.resolve({
    ok,
    status: ok ? 200 : 400,
    json: async () => body,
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

describe("NovoProjetoModal", () => {
  it("presets vêm da configuração, com Personalizado", async () => {
    fetchMock.mockReturnValueOnce(respond({ options: OPTIONS }));
    render(<NovoProjetoModal onClose={() => {}} onCreated={() => {}} />);

    const planejamento = await screen.findByLabelText("Planejamento");
    const labels = Array.from(planejamento.querySelectorAll("option")).map(
      (o) => o.textContent,
    );
    expect(labels).toEqual(["2h", "3h", "4h", "5h", "Personalizado"]);
    expect(planejamento).toHaveValue("120");

    fireEvent.change(screen.getByLabelText("Reserva Beta"), {
      target: { value: "custom" },
    });
    expect(screen.getByLabelText("Reserva Beta (horas)")).toBeVisible();
  });

  it("planejamento personalizado acima do limite bloqueia o envio", async () => {
    fetchMock.mockReturnValueOnce(respond({ options: OPTIONS }));
    render(<NovoProjetoModal onClose={() => {}} onCreated={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Planejamento"), {
      target: { value: "custom" },
    });
    fireEvent.change(screen.getByLabelText("Planejamento (horas)"), {
      target: { value: "8" },
    });
    expect(screen.getByText(/não pode passar de 5h/)).toBeVisible();
  });

  it("envia só a intenção — sem etapas — e marca o chamado de origem", async () => {
    const onCreated = vi.fn();
    fetchMock
      .mockReturnValueOnce(respond({ options: OPTIONS }))
      .mockReturnValueOnce(respond({ plan: { id: "plan-novo" } }));
    render(
      <NovoProjetoModal
        initial={{
          name: "Novo filtro de estoque",
          objective: "Pedido do cliente",
          ticketId: "ticket-9",
          ticketCode: "MF-0042",
        }}
        onClose={() => {}}
        onCreated={onCreated}
      />,
    );

    await screen.findByLabelText("Planejamento");
    expect(screen.getByLabelText("Nome")).toHaveValue("Novo filtro de estoque");
    expect(screen.getByText("MF-0042")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Data inicial"), {
      target: { value: "2026-09-15" },
    });
    fireEvent.change(screen.getByLabelText("Prazo previsto"), {
      target: { value: "2026-10-15" },
    });
    fireEvent.change(screen.getByLabelText("Planejamento"), {
      target: { value: "180" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Criar projeto" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("plan-novo"));
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe("/api/painel/planejamentos");
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      name: "Novo filtro de estoque",
      startDate: "2026-09-15",
      endDate: "2026-10-15",
      planningMinutes: 180,
      betaReserveMinutes: 120,
      ticketId: "ticket-9",
    });
    expect(body).not.toHaveProperty("stages");
    expect(body).not.toHaveProperty("origin");
  });

  it("erro ao carregar opções mostra retry", async () => {
    fetchMock.mockReturnValueOnce(respond(null, false));
    render(<NovoProjetoModal onClose={() => {}} onCreated={() => {}} />);
    expect(
      await screen.findByRole("button", { name: "Tentar de novo" }),
    ).toBeVisible();
  });
});
