// @vitest-environment jsdom
/**
 * Ao reabrir um negócio, todo select cuja lista chega por fetch (cliente,
 * estágio, contato, responsável, objeção, motivo da perda) mostra o valor
 * salvo — e não a primeira opção. Mesma causa do TarefaForm: <select>
 * não-controlado recebe o valor antes de a <option> existir.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { DealForm } from "./DealForm";
import type { DealDTO } from "@backend/lib/crm/types";

const RESPONSES: Record<string, unknown> = {
  "/api/painel/clientes?all=1": {
    clients: [
      { id: "c-1", companyName: "Açougue Central" },
      { id: "c-2", companyName: "Padaria Bom Pão" },
    ],
  },
  "/api/painel/equipe": {
    team: [
      { id: "u-1", name: "Ana" },
      { id: "u-2", name: "Bruno" },
    ],
  },
  "/api/painel/crm/contatos": {
    contacts: [
      { id: "ct-1", name: "Carla", clientId: "c-1" },
      { id: "ct-2", name: "Diego", clientId: "c-2" },
    ],
  },
  "/api/painel/crm/pipelines/p-1": {
    pipeline: {
      stages: [
        { id: "s-1", name: "Novo", category: "NEW" },
        { id: "s-2", name: "Negociação", category: "NEGOTIATION" },
        { id: "s-3", name: "Perdido", category: "LOST" },
      ],
    },
  },
  "/api/painel/crm/catalogo?kind=OBJECTION": {
    items: [
      { id: "o-1", name: "Preço" },
      { id: "o-2", name: "Prazo" },
    ],
  },
  "/api/painel/crm/catalogo?kind=LOSS_REASON": {
    items: [
      { id: "l-1", name: "Sem verba" },
      { id: "l-2", name: "Fechou com concorrente" },
    ],
  },
  "/api/painel/crm/catalogo?kind=TAG": { items: [] },
};

function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () => RESPONSES[String(url)] ?? {},
    })),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const DEAL = {
  id: "d-1",
  title: "Site novo",
  pipelineId: "p-1",
  clientId: "c-2",
  contactId: "ct-2",
  assigneeId: "u-2",
  stageId: "s-3",
  temperature: null,
  probability: null,
  estimatedValue: null,
  budgetMonthly: null,
  source: null,
  interest: null,
  nextAction: null,
  nextActionAt: null,
  objectionId: "o-2",
  lossReasonId: "l-2",
  tagNames: [],
} as unknown as DealDTO;

const select = (id: string) => document.getElementById(id) as HTMLSelectElement;

describe("DealForm — selects com lista assíncrona", () => {
  it("ao reabrir, todos os vínculos salvos aparecem selecionados", async () => {
    stubFetch();
    render(<DealForm initial={DEAL} onSuccess={vi.fn()} onCancel={vi.fn()} />);

    await screen.findByRole("option", { name: "Padaria Bom Pão" });
    await screen.findByRole("option", { name: "Bruno" });
    await screen.findByRole("option", { name: "Diego" });
    await screen.findByRole("option", { name: "Prazo" });
    await screen.findByRole("option", { name: "Fechou com concorrente" });

    expect(select("clientId").value).toBe("c-2");
    expect(select("stageId").value).toBe("s-3");
    expect(select("contactId").value).toBe("ct-2");
    expect(select("assigneeId").value).toBe("u-2");
    expect(select("objectionId").value).toBe("o-2");
    expect(select("lossReasonId").value).toBe("l-2");
  });

  it("criação com estágio pré-definido abre nesse estágio", async () => {
    stubFetch();
    render(
      <DealForm
        defaultPipelineId="p-1"
        defaultStageId="s-2"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    await screen.findByRole("option", { name: "Negociação" });
    expect(select("stageId").value).toBe("s-2");
    expect(select("clientId").value).toBe("");
  });

  it("trocar cliente e responsável mantém a escolha", async () => {
    stubFetch();
    render(<DealForm initial={DEAL} onSuccess={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByRole("option", { name: "Padaria Bom Pão" });
    await screen.findByRole("option", { name: "Bruno" });

    fireEvent.change(select("clientId"), { target: { value: "c-1" } });
    fireEvent.change(select("assigneeId"), { target: { value: "" } });
    expect(select("clientId").value).toBe("c-1");
    expect(select("assigneeId").value).toBe("");
  });
});
