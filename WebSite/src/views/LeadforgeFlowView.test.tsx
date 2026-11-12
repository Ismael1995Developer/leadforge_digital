// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { LeadforgeFlowView } from "./LeadforgeFlowView";

// Cabeçalho, rodapé, botão do WhatsApp e popup de contato têm testes próprios
// (e puxam tracking/contexto): aqui o que importa é o corpo da landing.
vi.mock("@website/components/layout/HeaderHome", () => ({
  default: () => <header data-testid="header" />,
}));
vi.mock("@website/components/layout/Footer", () => ({
  Footer: () => <footer data-testid="footer" />,
}));
vi.mock("@website/components/shared/WhatsAppFloat", () => ({
  WhatsAppFloat: () => null,
}));
const abrir = vi.fn();
vi.mock("@website/components/shared/LeadDialogProvider", () => ({
  useLeadDialog: () => ({ open: abrir }),
}));
vi.mock("@backend/lib/tracking", () => ({ trackMetaContact: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/leadforge-flow",
  useRouter: () => ({ push: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  abrir.mockClear();
});

describe("LeadforgeFlowView", () => {
  it("um único H1 e hierarquia de títulos sem salto", () => {
    render(<LeadforgeFlowView />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(
      /Organize contatos, funil de vendas e atendimento em um só lugar/,
    );
    const niveis = screen
      .getAllByRole("heading")
      .map((h) => Number(h.tagName.slice(1)));
    for (let i = 1; i < niveis.length; i += 1) {
      expect(niveis[i] - niveis[i - 1]).toBeLessThanOrEqual(1);
    }
  });

  it("CTA principal abre o formulário de contato existente, com a origem da página", () => {
    render(<LeadforgeFlowView />);
    const botoes = screen.getAllByRole("button", {
      name: /Solicitar demonstração/,
    });
    expect(botoes.length).toBeGreaterThanOrEqual(2);
    botoes[0].click();
    expect(abrir).toHaveBeenCalledWith("FlowHero");
  });

  it("CTA secundário leva às funcionalidades e o WhatsApp usa o número oficial", () => {
    render(<LeadforgeFlowView />);
    // Sem "#" na URL (regra do site): href é o caminho; o clique rola até a seção.
    const secundario = screen.getByRole("link", {
      name: /Conhecer funcionalidades/,
    });
    expect(secundario).toHaveAttribute("href", "/leadforge-flow");
    const destino = document.getElementById("recursos")!;
    expect(destino).not.toBeNull();
    const rolar = vi.fn();
    destino.scrollIntoView = rolar;
    secundario.click();
    expect(rolar).toHaveBeenCalled();
    const wa = screen.getByRole("link", { name: /Falar pelo WhatsApp/ });
    expect(wa.getAttribute("href")).toMatch(
      /^https:\/\/wa\.me\/5554994480488\?text=.*LeadForge%20Flow/,
    );
    expect(wa).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("cada recurso mostra o status e a prévia se identifica como ilustração", () => {
    render(<LeadforgeFlowView />);
    const recursos = document.getElementById("recursos")!;
    // Hoje nenhum recurso é acessível ao público: nada aparece como "Disponível".
    expect(within(recursos).queryAllByText("Disponível")).toHaveLength(0);
    expect(recursos.textContent).toMatch(/nenhum está liberado ao público/);
    expect(within(recursos).getAllByText("Em evolução").length).toBeGreaterThan(
      0,
    );
    expect(within(recursos).getAllByText("Planejado").length).toBeGreaterThan(
      0,
    );
    expect(
      screen.getByText(/não é uma captura de tela e não mostra dados reais/i),
    ).toBeInTheDocument();
  });

  it("planos sem valor, com aviso de que estão em definição; sem link de contratação", () => {
    render(<LeadforgeFlowView />);
    const planos = document.getElementById("planos")!;
    expect(within(planos).getByText("Free")).toBeInTheDocument();
    expect(within(planos).getByText("Plus")).toBeInTheDocument();
    expect(within(planos).getByText("Premium")).toBeInTheDocument();
    expect(planos.textContent).not.toMatch(/R\$|\d/);
    expect(planos.textContent).toMatch(/em definição/);
    // "Entrar" (/login) é permitido; cadastro e contratação, não (sem oferta).
    for (const link of screen.queryAllByRole("link")) {
      expect(link.getAttribute("href") ?? "").not.toMatch(
        /cadastro|checkout|assinar|contratar/,
      );
    }
  });

  it("FAQ visível com JSON-LD de FAQ e de software, ambos sem preço", () => {
    render(<LeadforgeFlowView />);
    expect(
      screen.getByRole("heading", {
        name: /Perguntas frequentes sobre o LeadForge Flow/,
      }),
    ).toBeInTheDocument();
    const tipos = Array.from(
      document.querySelectorAll('script[type="application/ld+json"]'),
    ).map((s) => JSON.parse(s.textContent ?? "{}")["@type"]);
    expect(tipos).toEqual(
      expect.arrayContaining([
        "SoftwareApplication",
        "FAQPage",
        "BreadcrumbList",
      ]),
    );
    for (const s of document.querySelectorAll(
      'script[type="application/ld+json"]',
    )) {
      expect(s.textContent).not.toMatch(/"offers"|"price"/);
    }
  });

  it("links internos: a oferta de CRM com WhatsApp e IA aparece como produto diferente", () => {
    render(<LeadforgeFlowView />);
    expect(
      screen.getByRole("link", { name: /CRM com WhatsApp e IA da LeadForge/ }),
    ).toHaveAttribute("href", "/crm-whatsapp-ia");
    expect(document.body.textContent).toMatch(
      /produto diferente do LeadForge Flow/,
    );
    expect(document.body.textContent).toMatch(/em preparação comercial/);
    expect(screen.getByRole("link", { name: "Início" })).toHaveAttribute(
      "href",
      "/",
    );
  });

  it("nenhuma imagem remota ou sem alternativa (sem CLS, sem dado real)", () => {
    render(<LeadforgeFlowView />);
    // Só a logo do produto (/brand/, com fallback em texto) é permitida.
    const imagens = [...document.querySelectorAll("img")].filter(
      (img) => !(img.getAttribute("src") ?? "").startsWith("/brand/"),
    );
    expect(imagens.length).toBe(0);
    expect(document.querySelectorAll("video, iframe").length).toBe(0);
  });
});
