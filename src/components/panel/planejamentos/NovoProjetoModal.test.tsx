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
  templates: [],
  defaultTemplateId: null,
  clients: [],
};

const TEMPLATE = {
  id: "tpl-1",
  name: "Integração",
  description: null,
  active: true,
  isDefault: true,
  complexity: null,
  taskCount: 2,
  totalTaskMinutes: 660,
  tasks: [
    {
      id: "i1",
      stageCode: "DEVELOPMENT" as const,
      title: "Criar integração",
      description: null,
      estimatedMinutes: 480,
      requiredForStageCompletion: true,
      position: 0,
    },
    {
      id: "i2",
      stageCode: "QA" as const,
      title: "Testes de ponta a ponta",
      description: null,
      estimatedMinutes: 180,
      requiredForStageCompletion: false,
      position: 0,
    },
  ],
};

const WITH_TEMPLATE = {
  ...OPTIONS,
  templates: [TEMPLATE],
  defaultTemplateId: TEMPLATE.id,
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

describe("NovoProjetoModal — modelos (C2.2)", () => {
  it("pré-seleciona o padrão, mostra prévia por etapa e total", async () => {
    fetchMock.mockReturnValueOnce(respond({ options: WITH_TEMPLATE }));
    render(<NovoProjetoModal onClose={() => {}} onCreated={() => {}} />);

    expect(await screen.findByLabelText("Modelo")).toHaveValue("tpl-1");
    const previa = screen.getByRole("region", { name: "Prévia do projeto" });
    expect(previa).toHaveTextContent("Desenvolvimento");
    expect(previa).toHaveTextContent("8h");
    expect(previa).toHaveTextContent("Testes internos / QA");
    expect(previa).toHaveTextContent("3h");
    // Planejamento (2h) + Beta (2h) das horas escolhidas + 8h + 3h.
    expect(previa).toHaveTextContent("Total estimado");
    expect(previa).toHaveTextContent("15h");
    expect(previa).toHaveTextContent("Tarefas");
  });

  it("revisar tarefas altera só o projeto novo e vai no corpo da criação", async () => {
    const onCreated = vi.fn();
    fetchMock.mockReturnValueOnce(respond({ options: WITH_TEMPLATE }));
    render(<NovoProjetoModal onClose={() => {}} onCreated={onCreated} />);
    await screen.findByLabelText("Modelo");

    fireEvent.click(screen.getByRole("button", { name: "Revisar tarefas" }));
    fireEvent.change(
      screen.getByLabelText("Título da tarefa 1 de Desenvolvimento"),
      { target: { value: "Criar integração B2B" } },
    );
    fireEvent.change(
      screen.getByLabelText("Horas da tarefa 1 de Desenvolvimento"),
      { target: { value: "10" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Remover Testes de ponta a ponta/ }),
    );

    fireEvent.change(screen.getByLabelText("Nome"), {
      target: { value: "Portal B2B" },
    });
    fireEvent.change(screen.getByLabelText("Prazo previsto"), {
      target: { value: "2026-12-01" },
    });
    fetchMock.mockReturnValueOnce(respond({ plan: { id: "novo" } }));
    fireEvent.click(screen.getByRole("button", { name: "Criar projeto" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("novo"));
    const call = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === "/api/painel/planejamentos" && init?.method === "POST",
    )!;
    const body = JSON.parse(call[1].body);
    expect(body.templateId).toBe("tpl-1");
    expect(body.tasks).toEqual([
      {
        stageCode: "DEVELOPMENT",
        title: "Criar integração B2B",
        estimatedMinutes: 600,
        requiredForStageCompletion: true,
      },
    ]);
  });

  it("sem modelo: cria projeto vazio, sem tarefas no corpo", async () => {
    const onCreated = vi.fn();
    fetchMock.mockReturnValueOnce(respond({ options: WITH_TEMPLATE }));
    render(<NovoProjetoModal onClose={() => {}} onCreated={onCreated} />);
    await screen.findByLabelText("Modelo");

    fireEvent.change(screen.getByLabelText("Modelo"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText("Nome"), {
      target: { value: "Projeto vazio" },
    });
    fireEvent.change(screen.getByLabelText("Prazo previsto"), {
      target: { value: "2026-12-01" },
    });
    fetchMock.mockReturnValueOnce(respond({ plan: { id: "p2" } }));
    fireEvent.click(screen.getByRole("button", { name: "Criar projeto" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("p2"));
    const call = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === "/api/painel/planejamentos" && init?.method === "POST",
    )!;
    const body = JSON.parse(call[1].body);
    expect(body.templateId).toBeUndefined();
    expect(body.tasks).toBeUndefined();
  });
});
