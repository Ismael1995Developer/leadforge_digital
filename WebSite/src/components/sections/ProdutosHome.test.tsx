// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ProdutosHome } from "./ProdutosHome";
import type { ProdutoHomeItem } from "@website/content/produtos";

afterEach(cleanup);

const item = (over: Partial<ProdutoHomeItem> = {}): ProdutoHomeItem => ({
  slug: "leadforge-crm",
  name: "LeadForge CRM",
  summary: "CRM para vender mais.",
  featured: false,
  path: "/produtos/leadforge-crm",
  priceFrom: 99,
  pricePeriod: "MONTHLY",
  ...over,
});

describe("ProdutosHome", () => {
  it("sem produtos não renderiza nada (a home fica como era)", () => {
    const { container } = render(<ProdutosHome items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("mostra nome, resumo, preço do pacote e link para a página do produto", () => {
    render(<ProdutosHome items={[item()]} />);
    expect(screen.getByText("LeadForge CRM")).toBeInTheDocument();
    expect(screen.getByText("CRM para vender mais.")).toBeInTheDocument();
    expect(screen.getByText(/R\$\s*99,00/)).toBeInTheDocument();
    expect(screen.getByText(/\/mês/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Conhecer/ })).toHaveAttribute(
      "href",
      "/produtos/leadforge-crm",
    );
  });

  it("sem preço no pacote o card não inventa valor", () => {
    render(
      <ProdutosHome items={[item({ priceFrom: null, pricePeriod: null })]} />,
    );
    expect(screen.queryByText(/a partir de/)).toBeNull();
  });
});
