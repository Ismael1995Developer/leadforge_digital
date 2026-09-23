// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { createRef } from "react";
import { AutoResizeTextarea } from "./AutoResizeTextarea";

afterEach(cleanup);

/** jsdom não faz layout de verdade: `scrollHeight` é sempre 0 num elemento
 *  real. Simula "o conteúdo ocupa X px" travando o getter, do jeito que
 *  qualquer lib de autosize precisa ser testada. */
function stubScrollHeight(el: HTMLElement, px: number) {
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    value: px,
  });
}

describe("AutoResizeTextarea", () => {
  it("cresce conforme o texto ocupa mais altura, disparado pelo onInput", () => {
    render(<AutoResizeTextarea data-testid="ta" />);
    const el = screen.getByTestId("ta") as HTMLTextAreaElement;

    stubScrollHeight(el, 40);
    fireEvent.input(el, { target: { value: "uma linha" } });
    expect(el.style.height).toBe("40px");

    stubScrollHeight(el, 96);
    fireEvent.input(el, {
      target: { value: "uma linha\nduas linhas\ntrês linhas\nquatro" },
    });
    expect(el.style.height).toBe("96px");
  });

  it("carrega conteúdo já existente e ajusta a altura já no primeiro render (não-controlado)", () => {
    // Simula o caso real: react-hook-form entrega o valor via defaultValue
    // (não-controlado), e o ajuste precisa acontecer no MOUNT, sem esperar
    // o usuário digitar nada.
    let capturedEl: HTMLTextAreaElement | null = null;
    const ref = (node: HTMLTextAreaElement | null) => {
      capturedEl = node;
      if (node) stubScrollHeight(node, 120);
    };

    render(
      <AutoResizeTextarea
        ref={ref}
        defaultValue={"texto\nlongo\njá\nsalvo\nantes"}
      />,
    );

    expect(capturedEl).not.toBeNull();
    expect((capturedEl as unknown as HTMLTextAreaElement).style.height).toBe(
      "120px",
    );
  });

  it("respeita a altura máxima e passa a rolar por dentro em vez de continuar crescendo", () => {
    render(<AutoResizeTextarea data-testid="ta" maxHeightPx={200} />);
    const el = screen.getByTestId("ta") as HTMLTextAreaElement;

    stubScrollHeight(el, 5000); // texto colado gigante
    fireEvent.input(el, { target: { value: "x".repeat(5000) } });

    expect(el.style.height).toBe("200px");
    expect(el.style.maxHeight).toBe("200px");
    expect(el.style.overflowY).toBe("auto");
  });

  it("nunca fica menor que minRows, mesmo vazio", () => {
    render(<AutoResizeTextarea data-testid="ta" minRows={6} />);
    const el = screen.getByTestId("ta") as HTMLTextAreaElement;
    expect(el.rows).toBe(6);
  });

  it("usa 4 linhas de mínimo por padrão", () => {
    render(<AutoResizeTextarea data-testid="ta" />);
    expect((screen.getByTestId("ta") as HTMLTextAreaElement).rows).toBe(4);
  });

  it("preserva quebras de linha no valor (comportamento nativo, não filtrado)", () => {
    render(<AutoResizeTextarea data-testid="ta" />);
    const el = screen.getByTestId("ta") as HTMLTextAreaElement;

    const texto = "linha 1\nlinha 2\n\nlinha 4 (pulou uma)";
    fireEvent.input(el, { target: { value: texto } });

    expect(el.value).toBe(texto);
  });

  it("encolhe de volta quando o texto é apagado", () => {
    render(<AutoResizeTextarea data-testid="ta" />);
    const el = screen.getByTestId("ta") as HTMLTextAreaElement;

    stubScrollHeight(el, 150);
    fireEvent.input(el, { target: { value: "muito texto aqui" } });
    expect(el.style.height).toBe("150px");

    stubScrollHeight(el, 40);
    fireEvent.input(el, { target: { value: "" } });
    expect(el.style.height).toBe("40px");
  });

  it("recalcula ao redimensionar a viewport (rotação de celular)", () => {
    render(<AutoResizeTextarea data-testid="ta" />);
    const el = screen.getByTestId("ta") as HTMLTextAreaElement;

    stubScrollHeight(el, 77);
    fireEvent(window, new Event("resize"));
    expect(el.style.height).toBe("77px");
  });

  it("remove o listener de resize ao desmontar (sem vazar handler)", () => {
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const { unmount } = render(<AutoResizeTextarea data-testid="ta" />);
    unmount();
    expect(removeSpy).toHaveBeenCalledWith("resize", expect.any(Function));
    removeSpy.mockRestore();
  });

  it("encaminha a ref pro elemento DOM real (focus por teclado funciona)", () => {
    const ref = createRef<HTMLTextAreaElement>();
    render(<AutoResizeTextarea ref={ref} />);

    expect(ref.current).toBeInstanceOf(HTMLTextAreaElement);
    ref.current?.focus();
    expect(document.activeElement).toBe(ref.current);
  });

  it("associa com label externo via id/htmlFor (aria correto)", () => {
    render(
      <>
        <label htmlFor="obs">Observações</label>
        <AutoResizeTextarea id="obs" />
      </>,
    );
    expect(screen.getByLabelText("Observações")).toBeInTheDocument();
  });

  it("embute resize-none e preserva classes extras do chamador", () => {
    render(<AutoResizeTextarea data-testid="ta" className="bg-navy-950" />);
    const el = screen.getByTestId("ta");
    expect(el.className).toContain("resize-none");
    expect(el.className).toContain("bg-navy-950");
  });

  it("não fixa largura própria — herda 100% do container (sem overflow horizontal)", () => {
    render(<AutoResizeTextarea data-testid="ta" />);
    const el = screen.getByTestId("ta") as HTMLTextAreaElement;
    expect(el.style.width).toBe("");
  });
});
