// @vitest-environment jsdom
/**
 * Modal compartilhado — card vira flex-column com teto real (nunca maior que
 * a viewport): header/footer fixos (`shrink-0`), só o corpo rola
 * (`min-h-0 flex-1 overflow-y-auto`). `footer` é aditivo — os ~40 usos
 * atuais que só passam {title, onClose, children} continuam funcionando
 * exatamente como antes.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Modal } from "./Modal";

afterEach(cleanup);

describe("Modal — API anterior (compatibilidade)", () => {
  it("renderiza título, conteúdo e botão de fechar sem `footer`", () => {
    render(
      <Modal title="Meu modal" onClose={vi.fn()}>
        <p>Conteúdo</p>
      </Modal>,
    );
    expect(screen.getByText("Meu modal")).toBeInTheDocument();
    expect(screen.getByText("Conteúdo")).toBeInTheDocument();
    expect(screen.getByLabelText("Fechar")).toBeInTheDocument();
    // Sem footer: nenhuma região extra de rodapé aparece.
    expect(document.querySelector(".border-t")).not.toBeInTheDocument();
  });

  it("Escape chama onClose", () => {
    const onClose = vi.fn();
    render(
      <Modal title="X" onClose={onClose}>
        <p>Y</p>
      </Modal>,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("clicar no overlay chama onClose; clicar dentro do card não", () => {
    const onClose = vi.fn();
    render(
      <Modal title="X" onClose={onClose}>
        <p>Conteúdo do card</p>
      </Modal>,
    );
    fireEvent.click(screen.getByText("Conteúdo do card"));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText("Fechar").closest(".fixed")!);
    expect(onClose).toHaveBeenCalled();
  });

  it("botão X (aria-label Fechar) chama onClose", () => {
    const onClose = vi.fn();
    render(
      <Modal title="X" onClose={onClose}>
        <p>Y</p>
      </Modal>,
    );
    fireEvent.click(screen.getByLabelText("Fechar"));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("Modal — estrutura nova (card como viewport)", () => {
  it("card é uma coluna flex com teto real (max-h), nunca maior que a viewport", () => {
    render(
      <Modal title="X" onClose={vi.fn()}>
        <p>Y</p>
      </Modal>,
    );
    const card = screen.getByText("X").closest(".rounded-2xl") as HTMLElement;
    expect(card.className).toMatch(/flex-col/);
    expect(card.className).toMatch(/max-h-\[calc\(100dvh/);
  });

  it("header não encolhe (shrink-0) e continua visível", () => {
    render(
      <Modal title="Cabeçalho" onClose={vi.fn()}>
        <p>Y</p>
      </Modal>,
    );
    const header = screen.getByText("Cabeçalho").closest("div");
    expect(header?.className).toMatch(/shrink-0/);
  });

  it("corpo é a região que rola (min-h-0 flex-1 overflow-y-auto), não o overlay", () => {
    render(
      <Modal title="X" onClose={vi.fn()}>
        <p data-testid="conteudo">Y</p>
      </Modal>,
    );
    const body = screen.getByTestId("conteudo").parentElement as HTMLElement;
    expect(body.className).toMatch(/min-h-0/);
    expect(body.className).toMatch(/flex-1/);
    expect(body.className).toMatch(/overflow-y-auto/);
  });

  it("`footer` renderiza numa região própria, fixa (shrink-0), separada do corpo", () => {
    render(
      <Modal
        title="X"
        onClose={vi.fn()}
        footer={<button type="button">Ação do rodapé</button>}
      >
        <p>Corpo</p>
      </Modal>,
    );
    const footerButton = screen.getByText("Ação do rodapé");
    const footerRegion = footerButton.closest(".border-t") as HTMLElement;
    expect(footerRegion).toBeInTheDocument();
    expect(footerRegion.className).toMatch(/shrink-0/);
    // Corpo e rodapé são irmãos, não um dentro do outro.
    expect(footerRegion.contains(screen.getByText("Corpo"))).toBe(false);
  });

  it("`contentClassName` é aditivo — não substitui as classes padrão do card", () => {
    render(
      <Modal title="X" onClose={vi.fn()} contentClassName="minha-classe-extra">
        <p>Y</p>
      </Modal>,
    );
    const card = screen.getByText("X").closest(".rounded-2xl") as HTMLElement;
    expect(card.className).toMatch(/minha-classe-extra/);
    expect(card.className).toMatch(/max-w-2xl/);
  });
});
