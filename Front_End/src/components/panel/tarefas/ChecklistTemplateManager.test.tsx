// @vitest-environment jsdom
/**
 * Integração do Modo JSON dentro do `ChecklistTemplateManager` — a validação
 * genérica (JSON inválido, schema inválido, campo desconhecido, payload
 * grande, `__proto__`) já é coberta em `AdvancedJsonEditor.test.tsx` com um
 * schema de teste; aqui cobrimos só os pontos específicos desta tela: o JSON
 * reflete o modelo real (schema/DTO do checklist), Aplicar preserva o dado ao
 * voltar pro visual, e Salvar continua indo pro MESMO endpoint de sempre
 * (criar/editar), sem endpoint nem repositório novo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  cleanup,
} from "@testing-library/react";
import { ChecklistTemplateManager } from "./ChecklistTemplateManager";
import type { ChecklistTemplateDTO } from "@backend/lib/checklist-templates/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";

const SPACE = {
  id: "marketing",
  name: "LeadForge Digital",
  accent: { badge: "from-orange-500 to-orange-400" },
} as unknown as SpaceConfig;

const EXISTING: ChecklistTemplateDTO = {
  ref: "tpl-1",
  name: "Onboarding cliente",
  description: "Passos do onboarding",
  category: "Clientes",
  items: [{ text: "Levantar requisitos" }, { text: "Configurar ambiente" }],
  builtin: false,
  space: null,
  active: true,
};

let fetchMock: ReturnType<typeof vi.fn>;

function mockList(templates: ChecklistTemplateDTO[]) {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ templates }),
  });
}

async function openJsonEditorFor(getRow: () => HTMLElement) {
  fireEvent.click(getRow());
  fireEvent.click(
    screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
  );
}

function getTextarea(): HTMLTextAreaElement {
  return document.querySelector("textarea") as HTMLTextAreaElement;
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("navigator", {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ChecklistTemplateManager — Modo JSON", () => {
  it("1. abrir um modelo existente para edição → JSON mostra exatamente os dados atuais (schema real)", async () => {
    mockList([EXISTING]);
    render(<ChecklistTemplateManager space={SPACE} onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByText("Onboarding cliente")).toBeInTheDocument(),
    );
    await openJsonEditorFor(() => screen.getByTitle("Editar"));

    const shown = JSON.parse(getTextarea().value);
    expect(shown).toEqual({
      name: "Onboarding cliente",
      description: "Passos do onboarding",
      category: "Clientes",
      space: null,
      items: [{ text: "Levantar requisitos" }, { text: "Configurar ambiente" }],
    });
  });

  it("5 e 9. editar no JSON, Aplicar → volta pro visual já atualizado, e Salvar faz PATCH no mesmo modelo (endpoint existente)", async () => {
    mockList([EXISTING]);
    render(<ChecklistTemplateManager space={SPACE} onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByText("Onboarding cliente")).toBeInTheDocument(),
    );
    await openJsonEditorFor(() => screen.getByTitle("Editar"));

    const edited = {
      name: "Onboarding cliente (rev.)",
      description: "Passos do onboarding",
      category: "Clientes",
      space: null,
      items: [{ text: "Levantar requisitos" }, { text: "Assinar contrato" }],
    };
    fireEvent.change(getTextarea(), {
      target: { value: JSON.stringify(edited) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    // Modal do JSON fechou e o form visual mostra o valor aplicado — nenhum
    // save automático ainda (Aplicar só atualiza estado local do editor).
    expect(screen.queryByRole("button", { name: "Aplicar" })).toBeNull();
    const nameInput = screen.getByPlaceholderText(
      "Nome do modelo",
    ) as HTMLInputElement;
    expect(nameInput.value).toBe("Onboarding cliente (rev.)");
    expect(fetchMock).toHaveBeenCalledTimes(1); // só o GET da lista — nada salvo ainda

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    mockList([EXISTING]); // reload após salvar
    fireEvent.click(screen.getByRole("button", { name: "Salvar modelo" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/checklist-templates/tpl-1",
        expect.objectContaining({ method: "PATCH" }),
      ),
    );
    const patchCall = fetchMock.mock.calls.find(
      (c) => c[0] === "/api/painel/checklist-templates/tpl-1",
    )!;
    const body = JSON.parse(patchCall[1].body);
    expect(body.name).toBe("Onboarding cliente (rev.)");
    expect(body.items).toEqual([
      { text: "Levantar requisitos" },
      { text: "Assinar contrato" },
    ]);
  });

  it("10. modelo novo → JSON parte do estado vazio, Aplicar preenche o visual, Salvar faz POST (criação) no mesmo endpoint", async () => {
    mockList([]);
    render(<ChecklistTemplateManager space={SPACE} onClose={vi.fn()} />);

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Novo modelo/ }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Novo modelo/ }));
    fireEvent.click(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    );

    expect(JSON.parse(getTextarea().value)).toEqual({
      name: "",
      space: null,
      items: [],
    });

    const created = {
      name: "Checklist novo cliente",
      category: "Onboarding",
      space: null,
      items: [{ text: "Enviar proposta" }],
    };
    fireEvent.change(getTextarea(), {
      target: { value: JSON.stringify(created) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    const nameInput = screen.getByPlaceholderText(
      "Nome do modelo",
    ) as HTMLInputElement;
    expect(nameInput.value).toBe("Checklist novo cliente");

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    mockList([]);
    fireEvent.click(screen.getByRole("button", { name: "Salvar modelo" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/checklist-templates",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    const postCall = fetchMock.mock.calls.find(
      (c) =>
        c[0] === "/api/painel/checklist-templates" && c[1]?.method === "POST",
    )!;
    const body = JSON.parse(postCall[1].body);
    expect(body.name).toBe("Checklist novo cliente");
    expect(body.items).toEqual([{ text: "Enviar proposta" }]);
  });

  it("Cancelar no JSON descarta a edição e mantém o form visual como estava", async () => {
    mockList([EXISTING]);
    render(<ChecklistTemplateManager space={SPACE} onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByText("Onboarding cliente")).toBeInTheDocument(),
    );
    await openJsonEditorFor(() => screen.getByTitle("Editar"));

    fireEvent.change(getTextarea(), {
      target: { value: JSON.stringify({ name: "Mudou tudo", items: [] }) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    const nameInput = screen.getByPlaceholderText(
      "Nome do modelo",
    ) as HTMLInputElement;
    expect(nameInput.value).toBe("Onboarding cliente");
  });

  it("variáveis dinâmicas: 'Inserir variável' escreve o placeholder no item ativo do editor visual", async () => {
    mockList([EXISTING]);
    render(<ChecklistTemplateManager space={SPACE} onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByText("Onboarding cliente")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTitle("Editar"));

    const itemInputs = screen.getAllByPlaceholderText(
      "Item do checklist",
    ) as HTMLInputElement[];
    expect(itemInputs[0].value).toBe("Levantar requisitos");

    const pickers = screen.getAllByRole("button", { name: "Inserir variável" });
    fireEvent.click(pickers[0]);
    fireEvent.click(screen.getByText("Título da tarefa"));

    expect(itemInputs[0].value).toBe("Levantar requisitos{{task.title}}");
    // Só o item clicado muda — o segundo item permanece intacto.
    expect(itemInputs[1].value).toBe("Configurar ambiente");
  });

  it("variáveis dinâmicas: 'Visualizar resultado' mostra o modelo com dados de exemplo, sem alterar nada", async () => {
    mockList([EXISTING]);
    render(<ChecklistTemplateManager space={SPACE} onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByText("Onboarding cliente")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTitle("Editar"));
    fireEvent.click(
      screen.getByRole("button", { name: /Visualizar resultado/ }),
    );

    expect(screen.getByText(/dados de exemplo/i)).toBeInTheDocument();
    const itemInputs = screen.getAllByPlaceholderText(
      "Item do checklist",
    ) as HTMLInputElement[];
    expect(itemInputs[0].value).toBe("Levantar requisitos"); // preview não altera o form
  });

  it("checklist com muitos itens: lista tem sua própria região de scroll e as ações do rodapé continuam acessíveis", async () => {
    const manyItems: ChecklistTemplateDTO = {
      ...EXISTING,
      items: Array.from({ length: 40 }, (_, i) => ({ text: `Item ${i + 1}` })),
    };
    mockList([manyItems]);
    render(<ChecklistTemplateManager space={SPACE} onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByText("Onboarding cliente")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTitle("Editar"));

    // Todos os 40 itens estão no DOM (visualizáveis rolando), não truncados.
    const itemInputs = screen.getAllByPlaceholderText("Item do checklist");
    expect(itemInputs).toHaveLength(40);

    // A <ul> dos itens é a região que rola — flex-1/min-h-0/overflow-y-auto,
    // não uma altura fixa em pixels.
    const itemsList = itemInputs[0].closest("ul") as HTMLElement;
    expect(itemsList.className).toMatch(/overflow-y-auto/);
    expect(itemsList.className).toMatch(/min-h-0/);
    expect(itemsList.className).toMatch(/flex-1/);
    expect(itemsList.className).not.toMatch(/max-h-\[\d/); // nunca altura fixa em px

    // Ações do rodapé continuam presentes e ficam numa região separada do
    // corpo (footer do Modal), nunca "depois" dos 40 itens no fluxo normal.
    const salvarButton = screen.getByRole("button", { name: "Salvar modelo" });
    expect(salvarButton).toBeInTheDocument();
    const footerRegion = salvarButton.closest(".border-t") as HTMLElement;
    expect(footerRegion).toBeInTheDocument();
    expect(footerRegion.contains(itemsList)).toBe(false);
    expect(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    ).toBeInTheDocument();
  });
});
