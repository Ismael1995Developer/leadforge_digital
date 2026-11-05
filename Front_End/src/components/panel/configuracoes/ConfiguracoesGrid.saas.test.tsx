// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { getSpace } from "@backend/lib/spaces/config";
import { ConfiguracoesGrid } from "./ConfiguracoesGrid";

afterEach(() => {
  cleanup();
});

describe("ConfiguracoesGrid — card do catálogo SaaS", () => {
  it("Administrador Master vê o card", () => {
    render(
      <ConfiguracoesGrid
        space={getSpace("marketing")}
        isTenantAdmin
        isMasterAdmin
      />,
    );
    expect(screen.getByRole("link", { name: "Catálogo SaaS" })).toHaveAttribute(
      "href",
      "/dashboard/configuracoes/saas",
    );
  });

  it("admin de tenant e colaborador não veem o card", () => {
    render(
      <ConfiguracoesGrid
        space={getSpace("marketing")}
        isTenantAdmin
        isMasterAdmin={false}
      />,
    );
    expect(screen.queryByText("Catálogo SaaS")).not.toBeInTheDocument();
    cleanup();
    render(
      <ConfiguracoesGrid
        space={getSpace("marketing")}
        isTenantAdmin={false}
        isMasterAdmin={false}
      />,
    );
    expect(screen.queryByText("Catálogo SaaS")).not.toBeInTheDocument();
  });
});
