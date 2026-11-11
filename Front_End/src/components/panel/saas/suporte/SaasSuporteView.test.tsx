// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { AdminSupportRequestDTO } from "@backend/lib/saas-support/types";
import { SaasSuporteView } from "./SaasSuporteView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const base: AdminSupportRequestDTO = {
  id: "cm" + "a".repeat(23),
  category: "BILLING",
  subject: "Cobrança duplicada",
  status: "OPEN",
  protocol: "OS-2026-0042",
  createdAt: "2026-11-10T12:00:00.000Z",
  organizationId: "org_1",
  organizationName: "Oficina Teste",
  ticketCode: "LF-0012",
  stuck: false,
};

function stub(items: AdminSupportRequestDTO[] | number) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      typeof items === "number"
        ? { ok: false, status: items, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => ({ items }) },
    ),
  );
}

describe("SaasSuporteView", () => {
  it("mostra a organização (com link), o assunto, a situação e o ticket", async () => {
    stub([base]);
    render(<SaasSuporteView />);
    expect(await screen.findByText("Cobrança duplicada")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Oficina Teste" })).toHaveAttribute(
      "href",
      "/dashboard/saas/organizacoes/org_1",
    );
    expect(screen.getByText(/Ticket LF-0012/)).toBeInTheDocument();
    expect(screen.getByText("Em análise")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Abrir a fila de Tickets" }),
    ).toHaveAttribute("href", "/dashboard/tickets");
  });

  it("pedido parado aparece com aviso e sem ticket", async () => {
    stub([
      {
        ...base,
        stuck: true,
        ticketCode: null,
        protocol: null,
        status: "RECEIVED",
      },
    ]);
    render(<SaasSuporteView />);
    expect(await screen.findByText("Parado")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("precisam de atenção");
    expect(screen.getByText(/Ainda sem ticket/)).toBeInTheDocument();
  });

  it("vazio e erro", async () => {
    stub([]);
    const a = render(<SaasSuporteView />);
    expect(
      await screen.findByText(/Nenhum chamado de cliente ainda/),
    ).toBeInTheDocument();
    a.unmount();
    stub(500);
    render(<SaasSuporteView />);
    expect(
      await screen.findByRole("button", { name: "Tentar de novo" }),
    ).toBeInTheDocument();
  });
});
