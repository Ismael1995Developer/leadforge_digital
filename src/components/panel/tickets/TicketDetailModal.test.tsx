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
import type { TicketDetailDTO, TicketDTO } from "@/lib/tickets/types";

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
    ...overrides,
  };
}

function mockApi(detail: Partial<TicketDetailDTO> = {}) {
  fetchMock.mockImplementation((url: string) => {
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
