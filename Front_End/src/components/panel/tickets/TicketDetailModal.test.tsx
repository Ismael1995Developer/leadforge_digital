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

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import { TicketDetailModal } from "./TicketDetailModal";
import type { TicketDetailDTO, TicketDTO } from "@backend/lib/tickets/types";

/**
 * Modal do chamado com o modal "Criar projeto" aberto por cima: Esc fecha só
 * o de cima. E o chamado mostra o projeto que ele originou.
 */

const fetchMock = vi.fn();

function ticket(overrides: Partial<TicketDTO> = {}): TicketDTO {
  return {
    id: "t1",
    space: "myfamily",
    number: 41,
    code: "MF-0041",
    type: "suporte",
    category: null,
    subject: "Integração de estoque",
    description: "Precisamos integrar o estoque",
    requesterName: "Cliente",
    requesterEmail: "cliente@example.test",
    requesterPhone: null,
    priority: "MEDIUM",
    priorityRequested: null,
    desiredDate: null,
    cep: null,
    address: null,
    addressNumber: null,
    complement: null,
    neighborhood: null,
    city: null,
    state: null,
    consent: true,
    consentAt: null,
    status: "OPEN",
    internalNotes: null,
    source: "public",
    taskId: null,
    createdAt: "2026-09-10T12:00:00.000Z",
    updatedAt: "2026-09-10T12:00:00.000Z",
    triageState: "READY",
    triageDueAt: null,
    triagedAt: "2026-09-10T13:00:00.000Z",
    technicalAnalysis: null,
    estimatedMinutes: 60,
    hourlyRateCentsSnapshot: null,
    estimatedAmountCents: null,
    billableAmountCents: null,
    billable: false,
    billingReason: null,
    exposureAtTriageCents: null,
    exposureLimitCentsSnapshot: null,
    requiresClientApproval: false,
    clientDecisionAt: null,
    decisionReason: null,
    deferredUntil: null,
    decidedByApproverEmail: null,
    approvalEscalatedAt: null,
    projectReference: null,
    projectPlanId: null,
    requestedProjectPlanId: null,
    projectLinkState: "NONE",
    projectLinkRequestedAt: null,
    projectLinkDecisionAt: null,
    projectLinkReason: null,
    projectStageCodeAtLink: null,
    workKind: null,
    billingKind: "NON_BILLABLE_OTHER",
    complementaryHoursRequired: false,
    closedAt: null,
    closureReason: null,
    ...overrides,
  };
}

function mockApi(detail: Partial<TicketDetailDTO> = {}) {
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      const patch = JSON.parse(String(init.body ?? "{}"));
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ ticket: ticket(patch) }),
      });
    }
    const body = url.endsWith("/api/painel/tickets/t1")
      ? {
          ticket: {
            ...ticket(),
            task: null,
            originatedProject: null,
            ...detail,
          },
        }
      : url.endsWith("/api/painel/planejamentos/opcoes")
        ? {
            options: {
              planning: {
                defaultMinutes: 120,
                maxMinutes: 300,
                presetMinutes: [120, 180],
              },
              betaReserve: { defaultMinutes: 120, presetMinutes: [60, 120] },
            },
          }
        : {};
    return Promise.resolve({ ok: true, status: 200, json: async () => body });
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TicketDetailModal", () => {
  it("mostra o cliente vinculado com acesso ao cadastro", async () => {
    mockApi({
      clientId: "client-1",
      client: { id: "client-1", companyName: "Acme Digital" },
    });
    render(
      <TicketDetailModal
        ticket={ticket({ clientId: "client-1" })}
        isAdmin
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );

    const clientLink = await screen.findByRole("link", {
      name: "Cliente: Acme Digital",
    });
    expect(clientLink).toHaveAttribute("href", "/dashboard/clientes/client-1");
  });

  it("Esc com 'Criar projeto' aberto fecha SÓ o modal de cima", async () => {
    mockApi();
    const onClose = vi.fn();
    render(
      <TicketDetailModal
        ticket={ticket()}
        isAdmin
        onClose={onClose}
        onChanged={() => {}}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: /Criar projeto a partir deste chamado/,
      }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "Criar projeto a partir do chamado",
      }),
    ).toBeVisible();

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() =>
      expect(
        screen.queryByRole("heading", {
          name: "Criar projeto a partir do chamado",
        }),
      ).toBeNull(),
    );
    expect(
      screen.getByRole("heading", { name: "Chamado MF-0041" }),
    ).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();

    // Sem modal por cima, o Esc volta a fechar o chamado.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("chamado que originou projeto mostra 'Projeto originado' e não oferece criar outro", async () => {
    mockApi({ originatedProject: { id: "plan-9", name: "Integração B2B" } });
    render(
      <TicketDetailModal
        ticket={ticket()}
        isAdmin
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );

    expect(await screen.findByText("Projeto originado")).toBeVisible();
    expect(screen.getByText("Integração B2B")).toBeVisible();
    const abrir = screen
      .getAllByRole("link", { name: /Abrir projeto/ })
      .find(
        (a) => a.getAttribute("href") === "/dashboard/planejamentos/plan-9",
      );
    expect(abrir).toBeDefined();
    expect(
      screen.queryByRole("button", {
        name: /Criar projeto a partir deste chamado/,
      }),
    ).toBeNull();
  });
});

/**
 * Etapa 9: a reclassificação virou uma ação dedicada. O salvar geral nunca
 * envia prioridade; o formulário de prioridade exige admin e motivo.
 */
describe("TicketDetailModal — reclassificação de prioridade", () => {
  /** Última chamada de `fetch` com `method: "PATCH"`, corpo já parseado. */
  function ultimoPatchBody(): Record<string, unknown> | undefined {
    const chamada = [...fetchMock.mock.calls]
      .reverse()
      .find(
        ([, init]) => (init as RequestInit | undefined)?.method === "PATCH",
      );
    if (!chamada) return undefined;
    return JSON.parse((chamada[1] as RequestInit).body as string);
  }

  it("prioridade INALTERADA: o PATCH não inclui `priority`, e as demais edições vão juntas", async () => {
    mockApi();
    render(
      <TicketDetailModal
        ticket={ticket({ priority: "MEDIUM" })}
        isAdmin
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    await screen.findByRole("heading", { name: "Chamado MF-0041" });

    fireEvent.change(
      screen.getByPlaceholderText(/Diagnóstico, encaminhamento/),
      { target: { value: "Retomando o atendimento." } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(ultimoPatchBody()).toBeDefined());
    const body = ultimoPatchBody()!;
    expect(body).not.toHaveProperty("priority");
    expect(body.internalNotes).toBe("Retomando o atendimento.");
    expect(body.status).toBe("OPEN");
  });

  it("admin altera em ação dedicada, com motivo, sem misturar status/notas", async () => {
    mockApi();
    render(
      <TicketDetailModal
        ticket={ticket({ priority: "MEDIUM" })}
        isAdmin
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    await screen.findByRole("heading", { name: "Chamado MF-0041" });

    fireEvent.change(screen.getByLabelText("Prioridade (aprovada)"), {
      target: { value: "URGENT" },
    });
    const priorityButton = screen.getByRole("button", {
      name: "Salvar prioridade",
    });
    expect(priorityButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Motivo da mudança/), {
      target: { value: "Impacto crítico confirmado" },
    });
    expect(priorityButton).toBeEnabled();

    fireEvent.click(priorityButton);

    await waitFor(() => expect(ultimoPatchBody()).toBeDefined());
    expect(ultimoPatchBody()).toEqual({
      priority: "URGENT",
      priorityChangeReason: "Impacto crítico confirmado",
    });
  });

  it("não-admin vê a prioridade, mas não recebe controles de reclassificação", async () => {
    mockApi();
    render(
      <TicketDetailModal
        ticket={ticket({ priority: "MEDIUM" })}
        isAdmin={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    await screen.findByRole("heading", { name: "Chamado MF-0041" });
    expect(screen.getByText("Média")).toBeVisible();
    expect(screen.queryByLabelText("Prioridade (aprovada)")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Salvar prioridade" }),
    ).toBeNull();
  });

  it("aba Histórico carrega a timeline sob demanda e preserva a edição dos detalhes", async () => {
    mockApi();
    render(
      <TicketDetailModal
        ticket={ticket()}
        isAdmin
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    const notas = await screen.findByPlaceholderText(/Diagnóstico/);
    fireEvent.change(notas, { target: { value: "rascunho não salvo" } });
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes("/historico")),
    ).toBe(false);

    fireEvent.click(screen.getByRole("tab", { name: "Histórico" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/tickets/t1/historico",
      ),
    );
    expect(notas).not.toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "Detalhes" }));
    expect(screen.getByPlaceholderText(/Diagnóstico/)).toHaveValue(
      "rascunho não salvo",
    );
  });
});
