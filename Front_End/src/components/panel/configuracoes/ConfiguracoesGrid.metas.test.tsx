// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { getSpace } from "@backend/lib/spaces/config";
import { ConfiguracoesGrid } from "./ConfiguracoesGrid";

afterEach(() => {
  cleanup();
});

describe("ConfiguracoesGrid — card Metas", () => {
  it("dono vê Metas nos espaços operacionais", () => {
    for (const id of ["marketing", "myfamily", "solar"] as const) {
      render(
        <ConfiguracoesGrid
          space={getSpace(id)}
          isTenantAdmin
          isMasterAdmin={false}
        />,
      );
      expect(screen.getByText("Metas")).toBeVisible();
      cleanup();
    }
  });

  it("(19) Particular não oferece métrica: sem card", () => {
    render(
      <ConfiguracoesGrid
        space={getSpace("particular")}
        isTenantAdmin
        isMasterAdmin={false}
      />,
    );
    expect(screen.queryByText("Metas")).not.toBeInTheDocument();
  });

  it("(20) quem não é dono/Master não vê o card", () => {
    render(
      <ConfiguracoesGrid
        space={getSpace("marketing")}
        isTenantAdmin={false}
        isMasterAdmin={false}
      />,
    );
    expect(screen.queryByText("Metas")).not.toBeInTheDocument();
    expect(screen.getByText("Conta")).toBeVisible();
  });
});
