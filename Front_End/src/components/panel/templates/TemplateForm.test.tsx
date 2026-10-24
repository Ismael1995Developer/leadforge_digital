// @vitest-environment jsdom
/**
 * MessageTemplate — JSON avançado + variáveis. A validação genérica do JSON
 * (parse inválido, chave perigosa, payload grande) já é coberta em
 * AdvancedJsonEditor.test.tsx com um schema de teste; aqui cobrimos só o que
 * é específico desta tela: o JSON reflete o schema REAL (category/channel/
 * title/body), Aplicar preserva o dado ao voltar pro visual, o seletor de
 * variáveis insere no corpo, e o preview resolve tanto placeholder legado
 * quanto moderno (§6/§8 do briefing).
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
import { TemplateForm } from "./TemplateForm";
import type { TemplateDTO } from "@backend/lib/templates/types";

const EXISTING: TemplateDTO = {
  id: "tpl-1",
  tenantId: "leadforge",
  space: "marketing",
  category: "Follow-up",
  title: "Follow-up padrão",
  body: "Olá {{nome}}, tudo bem? Aqui é da {{empresa}}.",
  channel: "WhatsApp",
  favorite: false,
  usageCount: 3,
  active: true,
  createdById: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  deletedAt: null,
};

let fetchMock: ReturnType<typeof vi.fn>;

function getTextarea(): HTMLTextAreaElement {
  const areas = document.querySelectorAll("textarea");
  return areas[areas.length - 1] as HTMLTextAreaElement;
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

describe("TemplateForm — criar/editar visual", () => {
  it("1. criar: preenche os campos e envia POST com category/title/channel/body", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ template: { ...EXISTING, id: "new-1" } }),
    });
    const onSuccess = vi.fn();
    render(<TemplateForm onCancel={vi.fn()} onSuccess={onSuccess} />);

    fireEvent.change(screen.getByLabelText("Título *"), {
      target: { value: "Novo follow-up" },
    });
    fireEvent.change(screen.getByLabelText("Mensagem *"), {
      target: { value: "Mensagem de teste" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Criar template" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/templates",
      expect.objectContaining({ method: "POST" }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toEqual({
      category: "Follow-up",
      title: "Novo follow-up",
      channel: "WhatsApp",
      body: "Mensagem de teste",
    });
  });

  it("2. editar: campos vêm pré-preenchidos do template existente, salvar faz PATCH no mesmo id", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ template: EXISTING }),
    });
    const onSuccess = vi.fn();
    render(
      <TemplateForm
        initial={EXISTING}
        onCancel={vi.fn()}
        onSuccess={onSuccess}
      />,
    );

    expect((screen.getByLabelText("Título *") as HTMLInputElement).value).toBe(
      "Follow-up padrão",
    );
    expect(getTextarea().value).toBe(EXISTING.body);

    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/templates/tpl-1",
      expect.objectContaining({ method: "PATCH" }),
    );
  });

  it("3. Excluir só aparece editando E com onDelete informado", () => {
    render(<TemplateForm onCancel={vi.fn()} onSuccess={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Excluir/ })).toBeNull();

    cleanup();
    render(
      <TemplateForm
        initial={EXISTING}
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /Excluir/ })).toBeInTheDocument();
  });

  it("4. rodapé (Cancelar/Salvar) fica numa região própria, separada do corpo — nunca escondido no fim do scroll", () => {
    render(
      <TemplateForm
        initial={EXISTING}
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );
    const salvar = screen.getByRole("button", { name: "Salvar" });
    const footerRegion = salvar.closest(".border-t") as HTMLElement;
    expect(footerRegion).toBeInTheDocument();
    expect(footerRegion.contains(getTextarea())).toBe(false);
  });
});

describe("TemplateForm — JSON avançado (visual ↔ JSON, mesmo payload)", () => {
  it("5. visual → JSON: abrir a edição avançada mostra exatamente os dados atuais do formulário", () => {
    render(
      <TemplateForm
        initial={EXISTING}
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    );
    expect(JSON.parse(getTextarea().value)).toEqual({
      category: "Follow-up",
      title: "Follow-up padrão",
      channel: "WhatsApp",
      body: "Olá {{nome}}, tudo bem? Aqui é da {{empresa}}.",
    });
  });

  it("6. JSON → visual: editar no JSON e Aplicar atualiza o formulário visual, sem salvar sozinho", () => {
    render(
      <TemplateForm
        initial={EXISTING}
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    );

    const edited = {
      category: "Proposta",
      title: "Título vindo do JSON",
      channel: "E-mail",
      body: "Corpo vindo do JSON com {{client.contactName}}",
    };
    fireEvent.change(getTextarea(), {
      target: { value: JSON.stringify(edited) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    expect(screen.queryByRole("button", { name: "Aplicar" })).toBeNull();
    expect((screen.getByLabelText("Título *") as HTMLInputElement).value).toBe(
      "Título vindo do JSON",
    );
    expect(getTextarea().value).toBe(
      "Corpo vindo do JSON com {{client.contactName}}",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("7. JSON com sintaxe inválida: mostra erro de parse, não aplica", () => {
    render(
      <TemplateForm
        initial={EXISTING}
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    );
    fireEvent.change(getTextarea(), { target: { value: "{ isso nao é json" } });
    fireEvent.click(screen.getByRole("button", { name: "Validar" }));

    expect(screen.getByText(/JSON inválido/i)).toBeInTheDocument();
  });

  it("8. JSON válido mas violando o schema (título curto demais): mostra erro do schema, não aplica", () => {
    render(<TemplateForm onCancel={vi.fn()} onSuccess={vi.fn()} />);
    fireEvent.click(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    );
    fireEvent.change(getTextarea(), {
      target: {
        value: JSON.stringify({
          category: "Follow-up",
          title: "X", // min(2) do schema real
          channel: "WhatsApp",
          body: "Corpo",
        }),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    expect(screen.getByText(/informe um título/i)).toBeInTheDocument();
    // Não fechou o editor JSON (Aplicar não foi aceito).
    expect(screen.getByRole("button", { name: "Aplicar" })).toBeInTheDocument();
  });

  it("9. JSON com chave perigosa (__proto__) é bloqueado", () => {
    render(<TemplateForm onCancel={vi.fn()} onSuccess={vi.fn()} />);
    fireEvent.click(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    );
    // `JSON.stringify({__proto__: ...})` nunca serializaria a chave (literal
    // de objeto trata `__proto__` como set do protótipo, não uma propriedade
    // própria) — por isso o texto é montado à mão, como um usuário colando
    // JSON malicioso realmente faria.
    fireEvent.change(getTextarea(), {
      target: {
        value:
          '{"category":"Follow-up","title":"Template válido","channel":"WhatsApp","body":"Corpo","__proto__":{"x":1}}',
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    expect(screen.getByText(/não permitida/i)).toBeInTheDocument();
  });
});

describe("TemplateForm — variáveis (picker + preview)", () => {
  it("10. Inserir variável escreve o placeholder moderno no corpo, no cursor", () => {
    render(<TemplateForm onCancel={vi.fn()} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Inserir variável" }));
    fireEvent.click(screen.getByText("Título do negócio"));

    expect(getTextarea().value).toBe("{{deal.title}}");
  });

  it("11. placeholder legado ({{nome}}/{{empresa}}) resolve corretamente no preview — compatibilidade (§6)", () => {
    render(
      <TemplateForm
        initial={EXISTING}
        onCancel={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Visualizar resultado" }),
    );

    expect(screen.getByText(/Contato de exemplo/)).toBeInTheDocument();
    expect(screen.getByText(/Empresa de exemplo/)).toBeInTheDocument();
    // Nada de aviso de "não reconhecida" pra chave legada válida.
    expect(screen.queryByText(/não reconhecida/)).toBeNull();
  });

  it("12. variável moderna nova resolve no preview junto com a legada (corpo misto)", () => {
    render(<TemplateForm onCancel={vi.fn()} onSuccess={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Mensagem *"), {
      target: { value: "{{nome}} — negócio: {{deal.title}}" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Visualizar resultado" }),
    );

    expect(
      screen.getByText(/Contato de exemplo — negócio: Negócio de exemplo/),
    ).toBeInTheDocument();
  });

  it("13. variável desconhecida (typo) aparece como não reconhecida no preview, sem quebrar o resto", () => {
    render(<TemplateForm onCancel={vi.fn()} onSuccess={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Mensagem *"), {
      target: { value: "{{nome}} — {{isso.nao.existe}}" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Visualizar resultado" }),
    );

    const warning = screen.getByText(/não reconhecida/);
    expect(warning.textContent).toContain("{{isso.nao.existe}}");
    // O resto do texto (parte legada) resolveu normalmente, mesmo com uma
    // variável desconhecida presente.
    expect(screen.getAllByText(/Contato de exemplo/).length).toBeGreaterThan(0);
  });
});
