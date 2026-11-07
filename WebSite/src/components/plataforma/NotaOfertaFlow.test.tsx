// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NotaOfertaFlow } from "./NotaOfertaFlow";

afterEach(cleanup);

describe("NotaOfertaFlow (página de CRM com WhatsApp e IA)", () => {
  it("separa as duas ofertas e leva à landing do SaaS, sem mexer em preço", () => {
    const { container } = render(<NotaOfertaFlow />);
    expect(container.textContent).toMatch(/oferta de CRM com WhatsApp e IA/);
    expect(container.textContent).toMatch(/é outro produto/);
    expect(container.textContent).toMatch(/sem planos ou valores/);
    expect(container.textContent).not.toMatch(/R\$/);
    expect(
      screen.getByRole("link", { name: /Conhecer o LeadForge Flow SaaS/ }),
    ).toHaveAttribute("href", "/leadforge-flow");
    expect(screen.getByRole("complementary")).toBeInTheDocument();
  });
});
