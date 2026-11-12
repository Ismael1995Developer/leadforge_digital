// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";

let pathname = "/dashboard/saas/organizacoes";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

import { TabBar, activeHref } from "./TabBar";

afterEach(cleanup);

const items = [
  { href: "/dashboard/saas", label: "Visão geral" },
  { href: "/dashboard/saas/organizacoes", label: "Organizações" },
];

describe("activeHref", () => {
  it("escolhe o maior prefixo por segmento", () => {
    const hrefs = items.map((i) => i.href);
    expect(activeHref(hrefs, "/dashboard/saas/organizacoes/org_1")).toBe(
      "/dashboard/saas/organizacoes",
    );
    expect(activeHref(hrefs, "/dashboard/saas")).toBe("/dashboard/saas");
  });

  it("não casa prefixo parcial de segmento", () => {
    expect(activeHref(["/dashboard/saas"], "/dashboard/saasx")).toBeNull();
  });
});

describe("TabBar", () => {
  it("marca só a aba atual com aria-current e expõe a navegação nomeada", () => {
    pathname = "/dashboard/saas/organizacoes/org_1";
    render(<TabBar items={items} ariaLabel="Seções da Gestão SaaS" />);
    expect(
      screen.getByRole("navigation", { name: "Seções da Gestão SaaS" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Organizações" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getByRole("link", { name: "Visão geral" }),
    ).not.toHaveAttribute("aria-current");
  });
});
