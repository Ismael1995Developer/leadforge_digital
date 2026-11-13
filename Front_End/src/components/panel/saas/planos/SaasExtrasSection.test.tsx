// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SaasExtrasSection, slugKey } from "./SaasExtrasSection";
import type { DraftAddons } from "./patch";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const metrics = [{ moduleKey: "flow.crm", metric: "openDeals" }];

function Harness({
  initial = {},
  onState,
}: {
  initial?: DraftAddons;
  onState: (value: DraftAddons) => void;
}) {
  const [addons, setAddons] = useState<DraftAddons>(initial);
  return (
    <SaasExtrasSection
      addons={addons}
      metrics={metrics}
      onChange={(next) => {
        setAddons(next);
        onState(next);
      }}
    />
  );
}

describe("SaasExtrasSection", () => {
  beforeEach(() => {
    // O hook de nomes dos planos lê /rotulos-planos; sem rede o padrão vale.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
  });

  it("sem extras mostra o vazio e o formulário de novo recurso", () => {
    render(<Harness onState={() => {}} />);
    expect(
      screen.getByText("Nenhum recurso extra nesta versão."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Novo recurso extra")).toBeInTheDocument();
  });

  it("adiciona com chave estável, sem valor até o Master definir", () => {
    const seen: DraftAddons[] = [];
    render(<Harness onState={(v) => seen.push(v)} />);
    fireEvent.change(screen.getByLabelText("Novo recurso extra"), {
      target: { value: "Usuário extra" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));
    const last = seen.at(-1)!;
    expect(Object.keys(last)).toEqual(["usuario_extra"]);
    expect(last.usuario_extra).toMatchObject({
      stack: "add",
      moduleKey: "flow.crm",
      metric: "openDeals",
      monthlyCents: null,
      packages: ["plus", "premium"],
    });
    expect(
      screen.getByText("Sem valor mensal o recurso não é publicado."),
    ).toBeInTheDocument();
  });

  it("recusa nome repetido e nome curto demais", () => {
    render(<Harness onState={() => {}} />);
    const input = screen.getByLabelText("Novo recurso extra");
    fireEvent.change(input, { target: { value: "!" } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));
    expect(screen.getByRole("alert")).toHaveTextContent("pelo menos 2");
    fireEvent.change(input, { target: { value: "Extra" } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));
    fireEvent.change(input, { target: { value: "extra" } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Já existe");
  });

  it("remove um extra pelo botão nomeado", () => {
    const seen: DraftAddons[] = [];
    render(
      <Harness
        onState={(v) => seen.push(v)}
        initial={{
          usuario_extra: {
            stack: "add",
            moduleKey: "flow.crm",
            metric: "openDeals",
            amount: 5,
            packages: ["plus"],
            monthlyCents: 1900,
            yearlyCents: null,
          },
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Remover o recurso extra usuario_extra",
      }),
    );
    expect(seen.at(-1)).toEqual({});
  });

  it("slugKey tira acento e símbolos", () => {
    expect(slugKey("  Armazenamento (10 GB)! ")).toBe("armazenamento_10_gb");
  });
});
