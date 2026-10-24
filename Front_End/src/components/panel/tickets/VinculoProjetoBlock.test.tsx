// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { VinculoProjetoBlock } from "./VinculoProjetoBlock";
import type { TicketDTO } from "@backend/lib/tickets/types";

/**
 * A decisão de vínculo consome só as rotas admin do C1.2 e envia só
 * intenção. O controle de acesso real é das rotas (testado em
 * vinculo-projeto/route.integration.test.ts).
 */

const fetchMock = vi.fn();

function respond(body: unknown, ok = true) {
  return Promise.resolve({
    ok,
    status: ok ? 200 : 400,
    json: async () => body,
  });
}

function ticket(overrides: Partial<TicketDTO> = {}): TicketDTO {
  return {
    id: "ticket-1",
    code: "MF-0041",
    projectReference: "Projeto integração estoque",
    projectLinkState: "REQUESTED",
    projectPlanId: null,
    projectStageCodeAtLink: null,
    projectLinkReason: null,
    workKind: null,
    billingKind: "PENDING",
    ...overrides,
  } as TicketDTO;
}

const ELEGIVEIS = [
  {
    id: "plan-beta",
    name: "Integração estoque",
    reason: "BETA",
    warrantyEndsAt: null,
  },
];

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("VinculoProjetoBlock", () => {
  it("admin: mostra a referência e SÓ os projetos que a API devolveu", async () => {
    fetchMock.mockReturnValueOnce(respond({ projects: ELEGIVEIS }));
    render(
      <VinculoProjetoBlock
        ticket={ticket()}
        isAdmin
        onDecided={() => {}}
        onCreateProject={() => {}}
      />,
    );

    expect(screen.getByText(/Projeto integração estoque/)).toBeVisible();
    const select = await screen.findByLabelText("Projetos elegíveis");
    const options = Array.from(select.querySelectorAll("option")).map(
      (o) => o.textContent,
    );
    expect(options).toEqual(["Selecione…", "Integração estoque — Beta"]);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/tickets/ticket-1/projetos-elegiveis",
    );
  });

  it("aprovar envia só intenção — nunca billable nem billingKind", async () => {
    const onDecided = vi.fn();
    fetchMock
      .mockReturnValueOnce(respond({ projects: ELEGIVEIS }))
      .mockReturnValueOnce(
        respond({
          ticket: ticket({
            projectLinkState: "APPROVED",
            projectPlanId: "plan-beta",
            workKind: "BUG",
            billingKind: "NON_BILLABLE_PROJECT",
          }),
        }),
      );
    render(
      <VinculoProjetoBlock
        ticket={ticket()}
        isAdmin
        onDecided={onDecided}
        onCreateProject={() => {}}
      />,
    );

    fireEvent.change(await screen.findByLabelText("Projetos elegíveis"), {
      target: { value: "plan-beta" },
    });
    fireEvent.click(screen.getByLabelText("Bug"));
    fireEvent.click(screen.getByRole("button", { name: /Aprovar vínculo/ }));

    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe("/api/painel/tickets/ticket-1/vinculo-projeto");
    const body = JSON.parse(init.body);
    expect(body).toEqual({
      decision: "APPROVE",
      projectPlanId: "plan-beta",
      workKind: "BUG",
    });
    expect(body).not.toHaveProperty("billable");
    expect(body).not.toHaveProperty("billingKind");
  });

  it("rejeitar exige motivo", async () => {
    fetchMock.mockReturnValueOnce(respond({ projects: [] }));
    render(
      <VinculoProjetoBlock
        ticket={ticket()}
        isAdmin
        onDecided={() => {}}
        onCreateProject={() => {}}
      />,
    );
    const rejeitar = await screen.findByRole("button", {
      name: /Rejeitar vínculo/,
    });
    expect(rejeitar).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "Não tem relação" },
    });
    expect(rejeitar).toBeEnabled();
    expect(
      screen.getByText(/Nenhum projeto em Beta ou com garantia válida/),
    ).toBeVisible();
  });

  it("colaborador: aviso somente leitura, sem decisão e sem buscar projetos", () => {
    render(
      <VinculoProjetoBlock
        ticket={ticket()}
        isAdmin={false}
        onDecided={() => {}}
        onCreateProject={() => {}}
      />,
    );
    expect(screen.getByText(/analisado por um administrador/)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Aprovar vínculo/ }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Criar projeto a partir/ }),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("vínculo aprovado: resumo com link para o projeto", () => {
    render(
      <VinculoProjetoBlock
        ticket={ticket({
          projectLinkState: "APPROVED",
          projectPlanId: "plan-beta",
          projectStageCodeAtLink: "BETA",
          workKind: "IMPROVEMENT",
          billingKind: "BILLABLE",
        })}
        isAdmin
        onDecided={() => {}}
        onCreateProject={() => {}}
      />,
    );
    expect(screen.getByText("Cobrança: Faturável")).toBeVisible();
    expect(screen.getByRole("link", { name: /Abrir projeto/ })).toHaveAttribute(
      "href",
      "/dashboard/planejamentos/plan-beta",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("admin cria projeto a partir do chamado quando não há vínculo aprovado", () => {
    const onCreateProject = vi.fn();
    fetchMock.mockReturnValue(respond({ projects: [] }));
    render(
      <VinculoProjetoBlock
        ticket={ticket()}
        isAdmin
        onDecided={() => {}}
        onCreateProject={onCreateProject}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: /Criar projeto a partir deste chamado/,
      }),
    );
    expect(onCreateProject).toHaveBeenCalled();
  });

  it("chamado que já originou projeto não oferece criar outro", () => {
    fetchMock.mockReturnValue(respond({ projects: [] }));
    render(
      <VinculoProjetoBlock
        ticket={ticket()}
        isAdmin
        onDecided={() => {}}
        onCreateProject={() => {}}
        canCreateProject={false}
      />,
    );
    expect(
      screen.queryByRole("button", {
        name: /Criar projeto a partir deste chamado/,
      }),
    ).toBeNull();
  });

  it("projeto indicado no portal: mostra nome e situação e já vem selecionado", async () => {
    fetchMock.mockReturnValueOnce(
      respond({
        projects: [
          ...ELEGIVEIS,
          {
            id: "plan-indicado",
            name: "Integração B2B/B2C",
            reason: "BETA",
            warrantyEndsAt: null,
          },
        ],
      }),
    );
    render(
      <VinculoProjetoBlock
        ticket={ticket({
          requestedProjectPlanId: "plan-indicado",
          projectReference: "Integração B2B/B2C",
        })}
        isAdmin
        onDecided={() => {}}
        onCreateProject={() => {}}
      />,
    );

    expect(
      screen.getByText("Projeto indicado pelo solicitante:"),
    ).toBeVisible();
    expect(await screen.findByText("Beta / Homologação")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByLabelText("Projetos elegíveis")).toHaveValue(
        "plan-indicado",
      ),
    );
    // Tipo continua sendo decisão do admin: nada pré-marcado.
    expect(screen.getByLabelText("Bug")).not.toBeChecked();
    expect(screen.getByLabelText("Melhoria")).not.toBeChecked();
  });

  it("projeto indicado que saiu do Beta/garantia: avisa e não pré-seleciona", async () => {
    fetchMock.mockReturnValueOnce(respond({ projects: ELEGIVEIS }));
    render(
      <VinculoProjetoBlock
        ticket={ticket({
          requestedProjectPlanId: "plan-que-saiu",
          projectReference: "Projeto antigo",
        })}
        isAdmin
        onDecided={() => {}}
        onCreateProject={() => {}}
      />,
    );
    expect(
      await screen.findByText(/não está mais em Beta nem em garantia válida/),
    ).toBeVisible();
    expect(screen.getByText("Projeto antigo")).toBeVisible();
    expect(screen.getByLabelText("Projetos elegíveis")).toHaveValue("");
  });
});
