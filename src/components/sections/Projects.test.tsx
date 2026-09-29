// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

vi.mock("../shared/LeadDialogProvider", () => ({
  useLeadDialog: () => ({ open: vi.fn() }),
}));

import { Projects } from "./Projects";
import { projects } from "../../content/projects";
import { CASES_AGENCIA_SLUGS } from "../../content/provaSocial";
import {
  DEMO_LANDING_PAGES,
  demoLandingPath,
} from "../../content/demoLandingPages";

afterEach(cleanup);

const casesPublicos = projects.filter((p) =>
  (CASES_AGENCIA_SLUGS as readonly string[]).includes(p.slug),
);

describe("Projects (portfólio público)", () => {
  it("mostra os cases da agência e as demonstrações, nessa ordem", () => {
    render(<Projects />);
    const titulos = screen
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    expect(titulos).toEqual([
      ...casesPublicos.map((p) => p.titulo),
      ...DEMO_LANDING_PAGES.map((d) => d.empresa),
    ]);
  });

  it("identifica cada demonstração como empresa fictícia e leva à página interna", () => {
    render(<Projects />);
    for (const demo of DEMO_LANDING_PAGES) {
      const card = screen
        .getByRole("heading", { level: 3, name: demo.empresa })
        .closest("div.group") as HTMLElement;
      expect(within(card).getByText(/empresa fictícia/)).toBeInTheDocument();
      expect(
        within(card).getByRole("link", { name: /Ver página/ }),
      ).toHaveAttribute("href", demoLandingPath(demo.slug));
      expect(within(card).queryByText("Ver site")).not.toBeInTheDocument();
    }
  });

  it("não exibe métricas sem comprovação registrada", () => {
    const { container } = render(<Projects />);
    const comMetrica = projects.filter((p) => p.resultado);
    expect(comMetrica.length).toBeGreaterThan(0);
    for (const project of comMetrica) {
      expect(container.textContent).not.toContain(project.resultado);
    }
  });

  it("aceita outro título e pode omitir a stack técnica (home)", () => {
    const stack = DEMO_LANDING_PAGES[0].stack.slice(0, 4).join(" · ");

    const { container, unmount } = render(<Projects />);
    expect(container.textContent).toContain(stack);
    unmount();

    render(<Projects title="Outro título" showStack={false} />);
    expect(
      screen.getByRole("heading", { level: 2, name: "Outro título" }),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(stack);
  });
});
