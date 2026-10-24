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
import { TicketPriorityReclass } from "./TicketPriorityReclass";
import type { TicketDTO } from "@backend/lib/tickets/types";

const fetchMock = vi.fn();

function ticket(over: Partial<TicketDTO> = {}): TicketDTO {
  return {
    id: "t1",
    space: "myfamily",
    number: 41,
    code: "MF-0041",
    type: "suporte",
    category: null,
    subject: "Assunto",
    description: null,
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
    ...over,
  };
}

function ultimoPatchBody(): Record<string, unknown> | undefined {
  const chamada = [...fetchMock.mock.calls]
    .reverse()
    .find(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");
  if (!chamada) return undefined;
  return JSON.parse((chamada[1] as RequestInit).body as string);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TicketPriorityReclass — não-admin", () => {
  it("mostra só a prioridade atual, nunca um formulário editável", () => {
    render(
      <TicketPriorityReclass
        ticket={ticket({ priority: "HIGH" })}
        canReclassify={false}
        onReclassified={() => {}}
      />,
    );

    expect(screen.getByText("Alta")).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Salvar prioridade/ }),
    ).toBeNull();
  });
});

describe("TicketPriorityReclass — admin", () => {
  it("sem mudar o seletor, não há campo de motivo nem botão de salvar", () => {
    render(
      <TicketPriorityReclass
        ticket={ticket({ priority: "MEDIUM" })}
        canReclassify
        onReclassified={() => {}}
      />,
    );

    expect(screen.getByRole("combobox")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Salvar prioridade/ }),
    ).toBeNull();
  });

  it("mudar o seletor exige motivo — botão fica desabilitado até 5 caracteres", () => {
    render(
      <TicketPriorityReclass
        ticket={ticket({ priority: "MEDIUM" })}
        canReclassify
        onReclassified={() => {}}
      />,
    );

    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "URGENT" },
    });
    const botao = screen.getByRole("button", { name: /Salvar prioridade/ });
    expect(botao).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Motivo da mudança/), {
      target: { value: "abcd" }, // 4 caracteres — ainda curto
    });
    expect(botao).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Motivo da mudança/), {
      target: { value: "Cliente pediu urgência." },
    });
    expect(botao).toBeEnabled();
  });

  it("voltar ao valor original esconde o formulário de motivo de novo", () => {
    render(
      <TicketPriorityReclass
        ticket={ticket({ priority: "MEDIUM" })}
        canReclassify
        onReclassified={() => {}}
      />,
    );
    const select = screen.getByRole("combobox");

    fireEvent.change(select, { target: { value: "URGENT" } });
    expect(screen.getByLabelText(/Motivo da mudança/)).toBeVisible();

    fireEvent.change(select, { target: { value: "MEDIUM" } });
    expect(screen.queryByLabelText(/Motivo da mudança/)).toBeNull();
  });

  it("salva: PATCH leva SÓ priority + priorityChangeReason, nunca status/notas", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ticket: ticket({ priority: "URGENT" }) }),
    });
    const onReclassified = vi.fn();
    render(
      <TicketPriorityReclass
        ticket={ticket({ priority: "MEDIUM" })}
        canReclassify
        onReclassified={onReclassified}
      />,
    );

    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "URGENT" },
    });
    fireEvent.change(screen.getByLabelText(/Motivo da mudança/), {
      target: { value: "Cliente pediu urgência." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Salvar prioridade/ }));

    await waitFor(() => expect(onReclassified).toHaveBeenCalledTimes(1));
    const body = ultimoPatchBody()!;
    expect(body).toEqual({
      priority: "URGENT",
      priorityChangeReason: "Cliente pediu urgência.",
    });
    expect(body).not.toHaveProperty("status");
    expect(body).not.toHaveProperty("internalNotes");
  });

  it("erro do backend (ex.: motivo curto/calendário indisponível) aparece e não chama onReclassified", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Não foi possível reclassificar." }),
    });
    const onReclassified = vi.fn();
    render(
      <TicketPriorityReclass
        ticket={ticket({ priority: "MEDIUM" })}
        canReclassify
        onReclassified={onReclassified}
      />,
    );

    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "URGENT" },
    });
    fireEvent.change(screen.getByLabelText(/Motivo da mudança/), {
      target: { value: "Cliente pediu urgência." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Salvar prioridade/ }));

    expect(
      await screen.findByText("Não foi possível reclassificar."),
    ).toBeVisible();
    expect(onReclassified).not.toHaveBeenCalled();
  });
});
