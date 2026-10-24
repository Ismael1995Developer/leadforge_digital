// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { getSpace } from "@backend/lib/spaces/config";
import { ConfiguracoesGrid } from "./ConfiguracoesGrid";

afterEach(() => {
  cleanup();
});

describe("ConfiguracoesGrid — card E-mails", () => {
  const space = getSpace("myfamily");

  it("admin vê o card E-mails", () => {
    render(
      <ConfiguracoesGrid space={space} isTenantAdmin isMasterAdmin={false} />,
    );
    expect(screen.getByText("E-mails")).toBeVisible();
  });

  it("não-admin não vê o card E-mails", () => {
    render(
      <ConfiguracoesGrid
        space={space}
        isTenantAdmin={false}
        isMasterAdmin={false}
      />,
    );
    expect(screen.queryByText("E-mails")).not.toBeInTheDocument();
    expect(screen.getByText("Conta")).toBeVisible();
  });
});
