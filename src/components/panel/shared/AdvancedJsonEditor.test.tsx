// @vitest-environment jsdom
/**
 * Testes do componente genérico `AdvancedJsonEditor` — schema de teste
 * próprio (não um dos schemas reais de template), porque o contrato deste
 * componente é o mesmo pra QUALQUER tipo: value/schema/onApply/example.
 * A integração com os schemas REAIS (ChecklistTemplate/MeetingTemplate) é
 * coberta nos testes de `ChecklistTemplateManager`/`TemplateManager`.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { z } from "zod";
import { AdvancedJsonEditor } from "./AdvancedJsonEditor";

const testSchema = z.object({
  name: z.string().trim().min(1, "Informe um nome"),
  items: z
    .array(z.object({ text: z.string().trim().min(1, "Informe o texto") }))
    .min(1, "Adicione ao menos um item"),
});
type TestValue = z.infer<typeof testSchema>;

const VALUE: TestValue = { name: "Modelo X", items: [{ text: "Item 1" }] };

vi.stubGlobal("navigator", {
  clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function getTextarea(): HTMLTextAreaElement {
  return document.querySelector("textarea") as HTMLTextAreaElement;
}

describe("AdvancedJsonEditor — abrir e converter estado atual em JSON", () => {
  it("1. abre já mostrando o `value` recebido, formatado como JSON", () => {
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(getTextarea().value).toBe(JSON.stringify(VALUE, null, 2));
  });
});

describe("AdvancedJsonEditor — Aplicar", () => {
  it("2. JSON válido → chama onApply com os dados parseados e fecha (onClose)", () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={onApply}
        onClose={onClose}
      />,
    );
    const next = { name: "Modelo Y", items: [{ text: "Outro item" }] };
    fireEvent.change(getTextarea(), {
      target: { value: JSON.stringify(next) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    expect(onApply).toHaveBeenCalledWith(next);
    expect(onClose).toHaveBeenCalled();
  });

  it("3. JSON sintaticamente inválido → NÃO aplica, mostra erro, onApply nunca chamado", () => {
    const onApply = vi.fn();
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(getTextarea(), { target: { value: "{ isso não é json" } });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByText(/JSON inválido/i)).toBeInTheDocument();
  });

  it("4. JSON sintaticamente válido mas reprovado pelo schema → mostra erro amigável com caminho (items[0].text), não aplica", () => {
    const onApply = vi.fn();
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(getTextarea(), {
      target: { value: JSON.stringify({ name: "X", items: [{ text: "" }] }) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByText(/items\[0\]\.text/)).toBeInTheDocument();
  });

  it("Cancelar → onClose sem onApply, edição descartada", () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={onApply}
        onClose={onClose}
      />,
    );
    fireEvent.change(getTextarea(), {
      target: { value: JSON.stringify({ name: "Mudou", items: [] }) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});

describe("AdvancedJsonEditor — Validar / Formatar", () => {
  it("Validar com JSON correto mostra 'JSON válido', sem chamar onApply", () => {
    const onApply = vi.fn();
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Validar" }));
    expect(screen.getByText(/JSON válido/i)).toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("Formatar reindenta um JSON válido compacto", () => {
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const compact = '{"name":"Z","items":[{"text":"a"}]}';
    fireEvent.change(getTextarea(), { target: { value: compact } });
    fireEvent.click(screen.getByRole("button", { name: "Formatar JSON" }));
    expect(getTextarea().value).toBe(
      JSON.stringify(JSON.parse(compact), null, 2),
    );
  });
});

describe("AdvancedJsonEditor — segurança", () => {
  it("7. campo desconhecido no JSON é silenciosamente removido pelo schema (nunca chega no onApply) — mesmo comportamento do schema fora do editor", () => {
    const onApply = vi.fn();
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(getTextarea(), {
      target: {
        value: JSON.stringify({
          name: "X",
          items: [{ text: "a" }],
          campoInventado: "nao deveria sobreviver",
        }),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    expect(onApply).toHaveBeenCalledWith({ name: "X", items: [{ text: "a" }] });
  });

  it("8. payload maior que o limite (100 KB) é rejeitado antes de qualquer parse, nunca aplica", () => {
    const onApply = vi.fn();
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );
    const huge = JSON.stringify({
      name: "X",
      items: [{ text: "a".repeat(200 * 1024) }],
    });
    fireEvent.change(getTextarea(), { target: { value: huge } });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByText(/grande demais/i)).toBeInTheDocument();
  });

  it("bloqueia __proto__ em qualquer nível do JSON, nunca aplica", () => {
    const onApply = vi.fn();
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(getTextarea(), {
      target: {
        value: '{"name":"X","items":[{"text":"a","__proto__":{"x":1}}]}',
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByText(/não permitida/i)).toBeInTheDocument();
  });
});

describe("AdvancedJsonEditor — exemplo e copiar", () => {
  it("'Usar exemplo' substitui o conteúdo pelo exemplo fornecido", () => {
    const example: TestValue = { name: "Exemplo", items: [{ text: "modelo" }] };
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        example={example}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Usar exemplo" }));
    expect(getTextarea().value).toBe(JSON.stringify(example, null, 2));
  });

  it("sem `example`, o botão 'Usar exemplo' não aparece", () => {
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Usar exemplo" }),
    ).not.toBeInTheDocument();
  });
});

describe("AdvancedJsonEditor — variáveis dinâmicas (extensão aditiva)", () => {
  it("sem `variableCategories`, nenhum seletor de variável aparece (compatibilidade)", () => {
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /Inserir variável/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Visualizar resultado/ }),
    ).not.toBeInTheDocument();
  });

  it("11. com `variableCategories`, inserir variável escreve o placeholder dentro do JSON (só como valor string)", () => {
    render(
      <AdvancedJsonEditor
        value={{ name: "", items: [] }}
        schema={testSchema}
        onApply={vi.fn()}
        onClose={vi.fn()}
        variableCategories={["task"]}
      />,
    );
    const textarea = getTextarea();
    textarea.focus();
    // Cursor logo depois de `"name": "` — dentro do valor string da chave.
    const pos = textarea.value.indexOf('"name": "') + '"name": "'.length;
    textarea.setSelectionRange(pos, pos);

    fireEvent.click(screen.getByRole("button", { name: /Inserir variável/ }));
    fireEvent.click(screen.getByText("Título da tarefa"));

    expect(textarea.value).toContain('"name": "{{task.title}}"');
  });

  it("`date` aparece no seletor mesmo com só `task` declarada", () => {
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={vi.fn()}
        onClose={vi.fn()}
        variableCategories={["task"]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Inserir variável/ }));
    expect(screen.getByText("Data de hoje")).toBeInTheDocument();
  });

  it("Visualizar resultado usa dados de exemplo, sem alterar o textarea", () => {
    render(
      <AdvancedJsonEditor
        value={{ name: "{{task.title}}", items: [{ text: "a" }] }}
        schema={testSchema}
        onApply={vi.fn()}
        onClose={vi.fn()}
        variableCategories={["task"]}
      />,
    );
    const before = getTextarea().value;
    fireEvent.click(
      screen.getByRole("button", { name: /Visualizar resultado/ }),
    );

    expect(screen.getByText(/dados de exemplo/i)).toBeInTheDocument();
    expect(getTextarea().value).toBe(before); // preview nunca escreve no editor
  });
});

describe("AdvancedJsonEditor — layout (área de ferramentas visível + Cancelar/Aplicar no rodapé)", () => {
  it("área de ferramentas (Formatar/Validar/Copiar/Inserir variável) fica ANTES do textarea, nunca depois", () => {
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={vi.fn()}
        onClose={vi.fn()}
        variableCategories={["task"]}
      />,
    );
    const body = document.body;
    const posOf = (el: Element) => {
      let n = 0;
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT);
      while (walker.nextNode()) {
        n++;
        if (walker.currentNode === el) return n;
      }
      return -1;
    };
    const textareaPos = posOf(getTextarea());
    const formatarPos = posOf(
      screen.getByRole("button", { name: "Formatar JSON" }),
    );
    const inserirVariavelPos = posOf(
      screen.getByRole("button", { name: /Inserir variável/ }),
    );
    expect(formatarPos).toBeGreaterThan(0);
    expect(formatarPos).toBeLessThan(textareaPos);
    expect(inserirVariavelPos).toBeLessThan(textareaPos);
  });

  it("Cancelar/Aplicar ficam numa região de rodapé fixa (fora do corpo que rola)", () => {
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const aplicar = screen.getByRole("button", { name: "Aplicar" });
    const cancelar = screen.getByRole("button", { name: "Cancelar" });
    const footerRegion = aplicar.closest(".border-t") as HTMLElement;
    expect(footerRegion).toBeInTheDocument();
    expect(footerRegion.contains(cancelar)).toBe(true);
    expect(footerRegion.contains(getTextarea())).toBe(false);
  });

  it("Cancelar/Aplicar continuam funcionando depois do reposicionamento", () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(
      <AdvancedJsonEditor
        value={VALUE}
        schema={testSchema}
        onApply={onApply}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(onApply).toHaveBeenCalledWith(VALUE);
    expect(onClose).toHaveBeenCalled();
  });
});
