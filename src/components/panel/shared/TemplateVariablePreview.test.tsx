// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { TemplateVariablePreview } from "./TemplateVariablePreview";

afterEach(cleanup);

describe("TemplateVariablePreview", () => {
  it("12. mostra o texto resolvido com dados de exemplo claramente identificados", () => {
    render(
      <TemplateVariablePreview
        text="Projeto {{project.name}}"
        categories={["project"]}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Visualizar resultado/ }),
    );

    expect(screen.getByText(/dados de exemplo/i)).toBeInTheDocument();
    expect(screen.getByText(/Projeto .*\(exemplo\)/)).toBeInTheDocument();
  });

  it("não mostra nada antes de clicar — preview é sob demanda, não automático", () => {
    render(
      <TemplateVariablePreview text="{{task.title}}" categories={["task"]} />,
    );
    expect(screen.queryByText(/dados de exemplo/i)).not.toBeInTheDocument();
  });

  it("template sem variáveis mostra o texto igual, sem erro", () => {
    render(
      <TemplateVariablePreview
        text="Texto fixo, sem chaves."
        categories={[]}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Visualizar resultado/ }),
    );
    expect(screen.getByText("Texto fixo, sem chaves.")).toBeInTheDocument();
  });

  it("respeita categoria indisponível mesmo no preview (não resolve o que o fluxo não permite)", () => {
    render(
      <TemplateVariablePreview
        text="{{client.companyName}}"
        categories={["task"]} // client não está disponível neste fluxo
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Visualizar resultado/ }),
    );
    expect(screen.getByText(/não deu pra pré-visualizar/i)).toBeInTheDocument();
    expect(screen.getByText(/não está disponível/i)).toBeInTheDocument();
  });

  it("fecha ao clicar de novo no botão", () => {
    render(
      <TemplateVariablePreview text="{{task.title}}" categories={["task"]} />,
    );
    const btn = screen.getByRole("button", { name: /Visualizar resultado/ });
    fireEvent.click(btn);
    expect(screen.getByText(/dados de exemplo/i)).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.queryByText(/dados de exemplo/i)).not.toBeInTheDocument();
  });
});
