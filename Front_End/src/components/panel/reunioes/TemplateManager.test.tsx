// @vitest-environment jsdom
/**
 * Integração do Modo JSON dentro do `TemplateManager` (reuniões) — a
 * validação genérica (JSON inválido, schema inválido, campo desconhecido,
 * payload grande, `__proto__`) já é coberta em `AdvancedJsonEditor.test.tsx`
 * com um schema de teste; aqui cobrimos só os pontos específicos desta tela:
 * o JSON reflete o modelo real (schema/DTO de reunião), Aplicar preserva o
 * dado ao voltar pro visual, e Salvar continua indo pro MESMO endpoint de
 * sempre (criar/editar via `onChanged`), sem endpoint nem repositório novo.
 *
 * Diferença em relação ao `ChecklistTemplateManager`: aqui a lista de
 * templates chega via prop (`templates`) e o reload é responsabilidade do
 * pai (`onChanged`) — não há fetch de listagem dentro deste componente.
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
import { TemplateManager } from "./TemplateManager";
import type { MeetingTemplateDTO } from "@backend/lib/reunioes/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";

const SPACE = {
  id: "marketing",
  name: "LeadForge Digital",
  accent: { badge: "from-orange-500 to-orange-400" },
} as unknown as SpaceConfig;

const EXISTING: MeetingTemplateDTO = {
  ref: "tpl-r1",
  name: "Reunião semanal",
  description: "Acompanhamento semanal",
  questions: [
    { id: "pauta", label: "Pauta", type: "textarea", required: true },
  ],
  defaultItems: [{ text: "Revisar métricas" }],
  builtin: false,
  space: null,
};

let fetchMock: ReturnType<typeof vi.fn>;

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

describe("TemplateManager (reuniões) — Modo JSON", () => {
  it("1. abrir um template existente para edição → JSON mostra exatamente os dados atuais (schema real)", () => {
    render(
      <TemplateManager
        space={SPACE}
        templates={[EXISTING]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTitle("Editar"));
    fireEvent.click(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    );

    expect(JSON.parse(getTextarea().value)).toEqual({
      name: "Reunião semanal",
      description: "Acompanhamento semanal",
      space: null,
      questions: [
        { id: "pauta", label: "Pauta", type: "textarea", required: true },
      ],
      defaultItems: [{ text: "Revisar métricas" }],
    });
  });

  it("5 e 9. editar no JSON, Aplicar → volta pro visual já atualizado, e Salvar faz PATCH no mesmo template (endpoint existente)", async () => {
    const onChanged = vi.fn();
    render(
      <TemplateManager
        space={SPACE}
        templates={[EXISTING]}
        onClose={vi.fn()}
        onChanged={onChanged}
      />,
    );

    fireEvent.click(screen.getByTitle("Editar"));
    fireEvent.click(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    );

    const edited = {
      name: "Reunião semanal (rev.)",
      description: "Acompanhamento semanal",
      space: null,
      questions: [
        { id: "pauta", label: "Pauta", type: "textarea", required: true },
        { id: "riscos", label: "Riscos", type: "text" },
      ],
      defaultItems: [{ text: "Revisar métricas" }],
    };
    fireEvent.change(getTextarea(), {
      target: { value: JSON.stringify(edited) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    // Fechou o modal de JSON e o form visual já mostra o valor aplicado —
    // nada foi salvo ainda (Aplicar só atualiza o estado local do editor).
    expect(screen.queryByRole("button", { name: "Aplicar" })).toBeNull();
    const nameInput = screen.getByPlaceholderText(
      "Nome do template",
    ) as HTMLInputElement;
    expect(nameInput.value).toBe("Reunião semanal (rev.)");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    fireEvent.click(screen.getByRole("button", { name: "Salvar template" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/reunioes/templates/tpl-r1",
      expect.objectContaining({ method: "PATCH" }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.name).toBe("Reunião semanal (rev.)");
    expect(body.questions).toEqual([
      { id: "pauta", label: "Pauta", type: "textarea", required: true },
      { id: "riscos", label: "Riscos", type: "text" },
    ]);
  });

  it("10. template novo → JSON parte do estado vazio, Aplicar preenche o visual, Salvar faz POST (criação) no mesmo endpoint", async () => {
    const onChanged = vi.fn();
    render(
      <TemplateManager
        space={SPACE}
        templates={[]}
        onClose={vi.fn()}
        onChanged={onChanged}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Novo template/ }));
    fireEvent.click(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    );

    expect(JSON.parse(getTextarea().value)).toEqual({
      name: "",
      space: null,
      questions: [],
      defaultItems: [],
    });

    const created = {
      name: "Reunião de kickoff",
      space: null,
      questions: [{ id: "escopo", label: "Escopo", type: "text" }],
      defaultItems: [{ text: "Definir responsáveis" }],
    };
    fireEvent.change(getTextarea(), {
      target: { value: JSON.stringify(created) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    const nameInput = screen.getByPlaceholderText(
      "Nome do template",
    ) as HTMLInputElement;
    expect(nameInput.value).toBe("Reunião de kickoff");

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    fireEvent.click(screen.getByRole("button", { name: "Salvar template" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/reunioes/templates",
      expect.objectContaining({ method: "POST" }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.name).toBe("Reunião de kickoff");
    expect(body.questions).toEqual([
      { id: "escopo", label: "Escopo", type: "text" },
    ]);
    expect(body.defaultItems).toEqual([{ text: "Definir responsáveis" }]);
  });

  it("Cancelar no JSON descarta a edição e mantém o form visual como estava", () => {
    render(
      <TemplateManager
        space={SPACE}
        templates={[EXISTING]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTitle("Editar"));
    fireEvent.click(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    );

    fireEvent.change(getTextarea(), {
      target: {
        value: JSON.stringify({
          name: "Mudou tudo",
          questions: [],
          defaultItems: [],
        }),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    const nameInput = screen.getByPlaceholderText(
      "Nome do template",
    ) as HTMLInputElement;
    expect(nameInput.value).toBe("Reunião semanal");
  });

  it("variáveis dinâmicas: 'Inserir variável' escreve o placeholder na pergunta ativa do editor visual", () => {
    render(
      <TemplateManager
        space={SPACE}
        templates={[EXISTING]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByTitle("Editar"));

    const labelInput = screen.getByPlaceholderText(
      "Rótulo da pergunta",
    ) as HTMLInputElement;
    expect(labelInput.value).toBe("Pauta");

    const pickers = screen.getAllByRole("button", { name: "Inserir variável" });
    fireEvent.click(pickers[0]); // primeiro picker = linha da pergunta
    fireEvent.click(screen.getByText("Nome do usuário"));

    expect(labelInput.value).toBe("Pauta{{user.name}}");
  });

  it("variáveis dinâmicas: picker do item padrão só oferece categorias resolvíveis no startMeeting (sem client/ticket)", () => {
    render(
      <TemplateManager
        space={SPACE}
        templates={[EXISTING]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByTitle("Editar"));

    const pickers = screen.getAllByRole("button", { name: "Inserir variável" });
    fireEvent.click(pickers[1]); // segundo picker = linha do item padrão

    expect(screen.getByText("Reunião")).toBeInTheDocument();
    expect(screen.queryByText("Cliente")).not.toBeInTheDocument();
    expect(screen.queryByText("Ticket")).not.toBeInTheDocument();
  });

  it("variáveis dinâmicas: 'Visualizar resultado' mostra o template com dados de exemplo, sem alterar nada", () => {
    render(
      <TemplateManager
        space={SPACE}
        templates={[EXISTING]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByTitle("Editar"));
    fireEvent.click(
      screen.getByRole("button", { name: /Visualizar resultado/ }),
    );

    expect(screen.getByText(/dados de exemplo/i)).toBeInTheDocument();
    const labelInput = screen.getByPlaceholderText(
      "Rótulo da pergunta",
    ) as HTMLInputElement;
    expect(labelInput.value).toBe("Pauta"); // preview não altera o form
  });

  it("template com muitas perguntas/itens: região de scroll própria e ações do rodapé continuam acessíveis (mesma correção do Checklist)", () => {
    const manyQuestions: MeetingTemplateDTO = {
      ...EXISTING,
      questions: Array.from({ length: 20 }, (_, i) => ({
        id: `q${i}`,
        label: `Pergunta ${i + 1}`,
        type: "text" as const,
      })),
      defaultItems: Array.from({ length: 20 }, (_, i) => ({
        text: `Item ${i + 1}`,
      })),
    };
    render(
      <TemplateManager
        space={SPACE}
        templates={[manyQuestions]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByTitle("Editar"));

    expect(screen.getAllByPlaceholderText("Rótulo da pergunta")).toHaveLength(
      20,
    );
    expect(screen.getAllByPlaceholderText("Item do checklist")).toHaveLength(
      20,
    );

    const salvarButton = screen.getByRole("button", {
      name: "Salvar template",
    });
    const footerRegion = salvarButton.closest(".border-t") as HTMLElement;
    expect(footerRegion).toBeInTheDocument();
    expect(
      footerRegion.contains(
        screen.getAllByPlaceholderText("Rótulo da pergunta")[0],
      ),
    ).toBe(false);
    expect(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    ).toBeInTheDocument();
  });
});
