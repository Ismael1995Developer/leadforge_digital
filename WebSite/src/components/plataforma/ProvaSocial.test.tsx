// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";

// Feature-045.13: o componente lê pelo cache das páginas públicas.
vi.mock("@backend/lib/public-site/cached", () => ({
  cachedProvaSocialStats: async () => ({
    negociosAtendidos: "—",
    leadsProcessados: "—",
    tempoRespostaMedio: "—",
  }),
  cachedClientLogos: async () => [],
}));

import { ProvaSocial } from "./ProvaSocial";
import { CASES_AGENCIA_SLUGS } from "../../content/provaSocial";
import { projects } from "../../content/projects";

afterEach(cleanup);

const cases = projects.filter((p) =>
  (CASES_AGENCIA_SLUGS as readonly string[]).includes(p.slug),
);

describe("ProvaSocial (cases da agência na LP do Flow)", () => {
  it("mostra a entrega sem exibir métricas sem comprovação registrada", async () => {
    const { container } = render(await ProvaSocial());
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      expect(screen.getByText(c.resumo)).toBeInTheDocument();
      if (c.resultado) {
        expect(container.textContent).not.toContain(c.resultado);
      }
    }
  });
});
