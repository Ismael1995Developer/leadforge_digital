// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { createRef, useState } from "react";
import { PasswordInput } from "./PasswordInput";

afterEach(cleanup);

function Formulario({ onSubmit }: { onSubmit: () => void }) {
  const [senha, setSenha] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <label htmlFor="senha">Senha</label>
      <PasswordInput
        id="senha"
        autoComplete="new-password"
        className="w-full px-3"
        value={senha}
        onChange={(e) => setSenha(e.target.value)}
      />
    </form>
  );
}

describe("PasswordInput", () => {
  it("começa oculto, com o botão de mostrar e espaço para o ícone", () => {
    render(<Formulario onSubmit={vi.fn()} />);
    const campo = screen.getByLabelText("Senha");
    const botao = screen.getByRole("button", { name: "Mostrar senha" });

    expect(campo).toHaveAttribute("type", "password");
    expect(campo).toHaveAttribute("autocomplete", "new-password");
    expect(campo).toHaveClass("pr-11");
    expect(botao).toHaveAttribute("type", "button");
    expect(botao).toHaveAttribute("aria-pressed", "false");
    expect(botao).toHaveAttribute("aria-controls", "senha");
  });

  it("alterna password ↔ text e o aria-label, sem enviar o form e sem perder o valor", () => {
    const onSubmit = vi.fn();
    render(<Formulario onSubmit={onSubmit} />);
    const campo = screen.getByLabelText("Senha") as HTMLInputElement;
    fireEvent.change(campo, { target: { value: "Senha@Ficticia1" } });

    fireEvent.click(screen.getByRole("button", { name: "Mostrar senha" }));
    expect(campo).toHaveAttribute("type", "text");
    expect(campo.value).toBe("Senha@Ficticia1");
    const ocultar = screen.getByRole("button", { name: "Ocultar senha" });
    expect(ocultar).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(ocultar);
    expect(campo).toHaveAttribute("type", "password");
    expect(campo.value).toBe("Senha@Ficticia1");
    expect(
      screen.getByRole("button", { name: "Mostrar senha" }),
    ).toHaveAttribute("aria-pressed", "false");

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("repassa o ref ao input (register do react-hook-form) e aceita a variante ui", () => {
    const ref = createRef<HTMLInputElement>();
    render(<PasswordInput ref={ref} variant="ui" aria-label="Senha" />);
    expect(ref.current).toBe(screen.getByLabelText("Senha"));
    // Classe do primitivo `Input`, com o padding do ícone por cima do `px-3`.
    expect(ref.current).toHaveClass("h-11", "pr-11");
  });
});
