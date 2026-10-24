// @vitest-environment jsdom
/**
 * Runtime de variáveis dinâmicas no `ChecklistTemplatePicker` (§7): o
 * template é aplicado no CLIENTE (sem round-trip ao servidor) usando o
 * contexto que o formulário de tarefa já tem em mãos. Tudo-ou-nada: se um
 * item não resolver, nada é aplicado, nada é apagado, erro claro aparece.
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
import { ChecklistTemplatePicker } from "./ChecklistTemplatePicker";
import type { ChecklistTemplateDTO } from "@backend/lib/checklist-templates/types";
import type { TemplateVariableContext } from "@backend/lib/templates/registry";
import type { SpaceAccent } from "@backend/lib/spaces/config";

const ACCENT = { badge: "from-orange-500 to-orange-400" } as SpaceAccent;

const TEMPLATE_COM_VARIAVEL: ChecklistTemplateDTO = {
  ref: "tpl-1",
  name: "Modelo com variável",
  items: [{ text: "Revisar {{task.title}}" }, { text: "Confirmar prazo" }],
  builtin: false,
  space: null,
  active: true,
};

const TEMPLATE_SEM_VARIAVEL: ChecklistTemplateDTO = {
  ref: "tpl-2",
  name: "Modelo simples",
  items: [{ text: "Item comum" }, { text: "Outro item" }],
  builtin: false,
  space: null,
  active: true,
};

let fetchMock: ReturnType<typeof vi.fn>;

function mockList(templates: ChecklistTemplateDTO[]) {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ templates }) });
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ChecklistTemplatePicker — runtime de variáveis", () => {
  it("13. contexto disponível → resolve a variável e aplica o texto já preenchido", async () => {
    mockList([TEMPLATE_COM_VARIAVEL]);
    const onApply = vi.fn();
    const context: TemplateVariableContext = {
      task: { title: "Enviar proposta" },
    };
    render(
      <ChecklistTemplatePicker
        hasExistingItems={false}
        accent={ACCENT}
        context={context}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("Modelo com variável")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Aplicar modelo" }));

    expect(onApply).toHaveBeenCalledWith(
      [
        { text: "Revisar Enviar proposta", done: false },
        { text: "Confirmar prazo", done: false },
      ],
      "replace",
    );
  });

  it("14. contexto ausente → NÃO aplica, NÃO apaga nada, mostra mensagem clara", async () => {
    mockList([TEMPLATE_COM_VARIAVEL]);
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(
      <ChecklistTemplatePicker
        hasExistingItems={false}
        accent={ACCENT}
        context={{}} // nenhuma categoria disponível (nem `task`)
        onApply={onApply}
        onClose={onClose}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("Modelo com variável")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Aplicar modelo" }));

    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(/Não deu pra aplicar/)).toBeInTheDocument();
    expect(screen.getByText(/não está disponível/)).toBeInTheDocument();
  });

  it("campo da categoria disponível mas sem valor (ex.: tarefa sem prazo) também bloqueia com mensagem clara", async () => {
    const templateComPrazo: ChecklistTemplateDTO = {
      ...TEMPLATE_COM_VARIAVEL,
      items: [{ text: "Prazo: {{task.dueDate}}" }],
    };
    mockList([templateComPrazo]);
    const onApply = vi.fn();
    render(
      <ChecklistTemplatePicker
        hasExistingItems={false}
        accent={ACCENT}
        context={{ task: { title: "X" } }} // task disponível, mas sem dueDate
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("Modelo com variável")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Aplicar modelo" }));

    expect(onApply).not.toHaveBeenCalled();
    expect(
      screen.getByText(/ainda não tem valor disponível/),
    ).toBeInTheDocument();
  });

  it("16. template sem nenhuma variável aplica exatamente como antes (compatibilidade)", async () => {
    mockList([TEMPLATE_SEM_VARIAVEL]);
    const onApply = vi.fn();
    render(
      <ChecklistTemplatePicker
        hasExistingItems={false}
        accent={ACCENT}
        context={{}}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("Modelo simples")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Aplicar modelo" }));

    expect(onApply).toHaveBeenCalledWith(
      [
        { text: "Item comum", done: false },
        { text: "Outro item", done: false },
      ],
      "replace",
    );
  });

  it("resolução acontece ANTES do confirm() de substituição — template inválido nunca chega a perguntar", async () => {
    mockList([TEMPLATE_COM_VARIAVEL]);
    const confirmMock = vi.fn().mockReturnValue(true);
    vi.stubGlobal("confirm", confirmMock);
    const onApply = vi.fn();
    render(
      <ChecklistTemplatePicker
        hasExistingItems
        accent={ACCENT}
        context={{}}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("Modelo com variável")).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Substituir checklist" }),
    );

    expect(confirmMock).not.toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
  });
});
