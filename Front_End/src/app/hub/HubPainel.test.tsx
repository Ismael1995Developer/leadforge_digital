// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HubPainel } from "./HubPainel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const linkedProject = {
  id: "p1",
  name: "Site",
  status: "IN_PROGRESS",
  stageCode: "QA",
  stageLabel: "Testes",
  deadline: "2026-12-15T00:00:00.000Z",
  deliveryVisible: true,
  version: 1,
  progressPercent: 50,
  decisions: [] as Array<{
    version: number;
    decision: "APPROVE" | "REQUEST_CHANGES";
    comment: string | null;
    createdAt: string;
  }>,
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const empty = {
  linked: false,
  organizationName: "Oficina",
  clientName: null,
  canApprove: false,
  emptyMessage: "Serviço da agência não faz parte do Free nem dos 90 dias.",
  projects: [],
};

describe("HubPainel", () => {
  it("mostra o vazio do Free e o campo do convite", () => {
    render(<HubPainel initial={empty} loadError={null} />);
    expect(screen.getByText(/não faz parte do Free/)).toBeTruthy();
    expect(screen.getByLabelText("Código do convite")).toBeTruthy();
    expect(screen.queryByText(/R\$/)).toBeNull();
  });

  it("mostra o erro de carga e o botão de tentar de novo", () => {
    render(<HubPainel initial={null} loadError="Falha ao carregar." />);
    expect(screen.getByRole("alert").textContent).toMatch(/Falha ao carregar/);
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
  });

  it("pede comentário antes de solicitar ajuste e mantém a aprovação focável", () => {
    render(
      <HubPainel
        loadError={null}
        initial={{
          linked: true,
          organizationName: "Oficina",
          clientName: "Cliente A",
          canApprove: true,
          emptyMessage: null,
          projects: [
            {
              id: "p1",
              name: "Site",
              status: "IN_PROGRESS",
              stageCode: "QA",
              stageLabel: "Testes",
              deadline: "2026-12-15T00:00:00.000Z",
              deliveryVisible: true,
              version: 4,
              progressPercent: 50,
              decisions: [],
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("Cliente A")).toBeTruthy();
    const ask = screen.getByRole("button", {
      name: "Pedir ajustes",
    }) as HTMLButtonElement;
    expect(ask.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Comentário para pedir ajuste"), {
      target: { value: "Capa" },
    });
    expect(ask.disabled).toBe(false);
    expect(
      screen.getByRole("button", { name: "Aprovar entrega" }),
    ).toBeTruthy();
  });

  it("revisão nova reabre a decisão e a revisão já decidida não", () => {
    render(
      <HubPainel
        loadError={null}
        initial={{
          linked: true,
          organizationName: "Oficina",
          clientName: "Cliente A",
          canApprove: true,
          emptyMessage: null,
          projects: [
            {
              id: "p1",
              name: "Site",
              status: "IN_PROGRESS",
              stageCode: "QA",
              stageLabel: "Testes",
              deadline: "2026-12-15T00:00:00.000Z",
              deliveryVisible: true,
              version: 4,
              progressPercent: 50,
              decisions: [
                {
                  version: 3,
                  decision: "APPROVE",
                  comment: null,
                  createdAt: "2026-11-05T12:00:00.000Z",
                },
              ],
            },
          ],
        }}
      />,
    );
    expect(screen.getByText(/Versão 3/)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Aprovar entrega" }),
    ).toBeTruthy();
  });

  // Regressão (Bug-018): o estado inicial vinha só da prop e o
  // `router.refresh()` não o substituía. Depois do aceite, a tela seguia com o
  // formulário do convite e sem projetos até recarregar a página.
  it("depois de aceitar o convite mostra o cliente e os projetos sem recarregar a página", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/hub/convites/aceitar")) {
        return jsonResponse({ organizationId: "org" });
      }
      if (url.endsWith("/api/hub/projetos")) {
        return jsonResponse({
          linked: true,
          organizationName: "Oficina",
          clientName: "Cliente A",
          canApprove: true,
          emptyMessage: null,
          projects: [linkedProject],
        });
      }
      return jsonResponse({ error: "inesperado" }, 500);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<HubPainel initial={empty} loadError={null} />);
    fireEvent.change(screen.getByLabelText("Código do convite"), {
      target: { value: "c".repeat(32) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aceitar convite" }));
    expect(await screen.findByText("Cliente A")).toBeTruthy();
    expect(screen.getByText("Site")).toBeTruthy();
    expect(screen.queryByLabelText("Código do convite")).toBeNull();
    expect(screen.getByText("Convite aceito.")).toBeTruthy();
  });

  it("depois de decidir mostra a decisão registrada sem recarregar a página", async () => {
    const decided = {
      ...linkedProject,
      decisions: [
        {
          version: 1,
          decision: "APPROVE" as const,
          comment: null,
          createdAt: "2026-11-05T12:00:00.000Z",
        },
      ],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/hub/projetos/decisao")) {
        return jsonResponse({ id: "d1" });
      }
      if (url.endsWith("/api/hub/projetos")) {
        return jsonResponse({
          linked: true,
          organizationName: "Oficina",
          clientName: "Cliente A",
          canApprove: true,
          emptyMessage: null,
          projects: [decided],
        });
      }
      return jsonResponse({ error: "inesperado" }, 500);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <HubPainel
        loadError={null}
        initial={{
          linked: true,
          organizationName: "Oficina",
          clientName: "Cliente A",
          canApprove: true,
          emptyMessage: null,
          projects: [linkedProject],
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Aprovar entrega" }));
    expect(await screen.findByText(/Versão 1: aprovada/)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Aprovar entrega" }),
    ).toBeNull();
    expect(screen.getByText("Entrega aprovada.")).toBeTruthy();
  });

  it("sem permissão não mostra aprovar", () => {
    render(
      <HubPainel
        loadError={null}
        initial={{
          linked: true,
          organizationName: "Oficina",
          clientName: "Cliente A",
          canApprove: false,
          emptyMessage: null,
          projects: [
            {
              id: "p1",
              name: "Site",
              status: "IN_PROGRESS",
              stageCode: null,
              stageLabel: null,
              deadline: "2026-12-15T00:00:00.000Z",
              deliveryVisible: true,
              version: 1,
              progressPercent: null,
              decisions: [],
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("Sem permissão para decidir.")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Aprovar entrega" }),
    ).toBeNull();
  });
});
