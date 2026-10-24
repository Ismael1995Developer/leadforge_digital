// @vitest-environment jsdom
import { useRef, useState } from "react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { TemplateVariablePicker } from "./TemplateVariablePicker";
import type { VariableCategory } from "@backend/lib/templates/registry";

function Wrapper({
  initial = "",
  categories,
  compact = false,
}: {
  initial?: string;
  categories: VariableCategory[];
  compact?: boolean;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div>
      <input
        ref={ref}
        data-testid="field"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <TemplateVariablePicker
        categories={categories}
        inputRef={ref}
        value={value}
        onChange={setValue}
        compact={compact}
      />
    </div>
  );
}

beforeEach(() => {
  vi.stubGlobal("navigator", {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("TemplateVariablePicker", () => {
  it("9. mostra só as categorias disponíveis para este contexto", () => {
    render(<Wrapper categories={["task", "space"]} />);
    fireEvent.click(screen.getByRole("button", { name: /Inserir variável/ }));

    expect(screen.getByText("Tarefa")).toBeInTheDocument();
    // "space"/"date" agrupam sob o rótulo "Sistema" (§4).
    expect(screen.getAllByText("Sistema").length).toBeGreaterThan(0);
    expect(screen.queryByText("Cliente")).not.toBeInTheDocument();
    expect(screen.queryByText("Reunião")).not.toBeInTheDocument();
  });

  it("`date` aparece mesmo sem ser passada explicitamente nas categorias", () => {
    render(<Wrapper categories={["task"]} />);
    fireEvent.click(screen.getByRole("button", { name: /Inserir variável/ }));
    expect(screen.getByText("Data de hoje")).toBeInTheDocument();
  });

  it("10. clicar numa variável insere o placeholder no cursor atual do campo", () => {
    render(<Wrapper initial="Antes  depois" categories={["task"]} />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    input.setSelectionRange(6, 6); // logo após "Antes "

    fireEvent.click(screen.getByRole("button", { name: /Inserir variável/ }));
    fireEvent.click(screen.getByText("Título da tarefa"));

    expect(input.value).toBe("Antes {{task.title}} depois");
  });

  it("insere no fim quando o campo nunca foi focado (sem seleção)", () => {
    render(<Wrapper initial="Prefixo: " categories={["task"]} />);
    fireEvent.click(screen.getByRole("button", { name: /Inserir variável/ }));
    fireEvent.click(screen.getByText("Título da tarefa"));

    const input = screen.getByTestId("field") as HTMLInputElement;
    expect(input.value).toBe("Prefixo: {{task.title}}");
  });

  it("fecha o seletor depois de inserir", () => {
    render(<Wrapper categories={["task"]} />);
    fireEvent.click(screen.getByRole("button", { name: /Inserir variável/ }));
    fireEvent.click(screen.getByText("Título da tarefa"));
    expect(screen.queryByText("Título da tarefa")).not.toBeInTheDocument();
  });

  it("copiar é uma ação secundária — não insere no campo, só copia", async () => {
    render(<Wrapper categories={["task"]} />);
    fireEvent.click(screen.getByRole("button", { name: /Inserir variável/ }));
    fireEvent.click(screen.getByTitle("Copiar placeholder {{task.title}}"));

    // O botão de copiar não deve alterar o valor do campo.
    const input = screen.getByTestId("field") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      "{{task.title}}",
    );
  });

  it("modo compact esconde o texto mas mantém o nome acessível 'Inserir variável'", () => {
    render(<Wrapper categories={["task"]} compact />);
    const button = screen.getByRole("button", { name: "Inserir variável" });
    expect(button).toBeInTheDocument();
    expect(button.textContent?.trim()).toBe("");
  });
});
