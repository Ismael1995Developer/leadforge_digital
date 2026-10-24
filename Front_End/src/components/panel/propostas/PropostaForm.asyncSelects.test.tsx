// @vitest-environment jsdom
/**
 * Ao reabrir uma proposta, o cliente (ou o negócio) vinculado aparece
 * selecionado depois que a lista carrega — a lista chega por fetch, depois de
 * o formulário montar.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { PropostaForm } from "./PropostaForm";
import type { ProposalDTO } from "@backend/lib/propostas/types";

function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = String(url);
      const body = u.startsWith("/api/painel/clientes")
        ? {
            clients: [
              { id: "c-1", companyName: "Açougue Central" },
              { id: "c-2", companyName: "Padaria Bom Pão" },
            ],
          }
        : u === "/api/painel/crm"
          ? {
              board: {
                columns: {
                  NEW: [
                    { id: "d-1", title: "Negócio A", stage: "NEW" },
                    { id: "d-2", title: "Negócio B", stage: "NEW" },
                  ],
                },
              },
            }
          : u === "/api/painel/servicos"
            ? { services: [] }
            : u === "/api/painel/combos"
              ? { combos: [] }
              : {};
      return { ok: true, json: async () => body };
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function proposal(overrides: Partial<ProposalDTO>): ProposalDTO {
  return {
    id: "prop-1",
    title: "Proposta",
    dealId: null,
    clientId: null,
    items: [],
    discount: null,
    notes: null,
    validUntil: null,
    ...overrides,
  } as ProposalDTO;
}

const select = (id: string) => document.getElementById(id) as HTMLSelectElement;

describe("PropostaForm — vínculo com lista assíncrona", () => {
  it("proposta de cliente direto reabre com o cliente selecionado", async () => {
    stubFetch();
    render(
      <PropostaForm
        initial={proposal({ clientId: "c-2" })}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    await screen.findByRole("option", { name: "Padaria Bom Pão" });
    expect(select("clientId").value).toBe("c-2");
  });

  it("proposta de negócio reabre com o negócio selecionado", async () => {
    stubFetch();
    render(
      <PropostaForm
        initial={proposal({ dealId: "d-2" })}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    await screen.findByRole("option", { name: "Negócio B" });
    expect(select("dealId").value).toBe("d-2");
  });

  it("criação a partir de um cliente já abre com ele selecionado", async () => {
    stubFetch();
    render(
      <PropostaForm
        prefillClientId="c-1"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    await screen.findByRole("option", { name: "Açougue Central" });
    expect(select("clientId").value).toBe("c-1");
  });

  it("criação a partir de um negócio já abre com ele selecionado", async () => {
    stubFetch();
    render(
      <PropostaForm
        prefillDealId="d-1"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    await screen.findByRole("option", { name: "Negócio A" });
    expect(select("dealId").value).toBe("d-1");
  });
});
