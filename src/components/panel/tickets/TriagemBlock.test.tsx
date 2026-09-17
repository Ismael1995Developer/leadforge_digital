// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { TriagemBlock } from "./TriagemBlock";
import type { TicketDTO } from "@/lib/tickets/types";

/**
 * A rota de triagem é `requireAdmin`. Aqui só se garante que o colaborador
 * não recebe um formulário que o servidor recusaria — o controle de acesso
 * de verdade é o da rota (ver triagem/route.integration.test.ts).
 */

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: false, json: async () => null });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function ticket(overrides: Partial<TicketDTO> = {}): TicketDTO {
  return {
    id: "ticket-1",
    code: "MF-0001",
    priority: "MEDIUM",
    triageState: "PENDING_TRIAGE",
    billable: null,
    estimatedMinutes: null,
    hourlyRateCentsSnapshot: null,
    estimatedAmountCents: null,
    technicalAnalysis: null,
    ...overrides,
  } as TicketDTO;
}

describe("TriagemBlock — permissão", () => {
  it("sem permissão: aviso somente leitura, sem buscar a prévia financeira", () => {
    render(
      <TriagemBlock
        ticket={ticket()}
        attachments={[]}
        onTriaged={() => {}}
        canTriage={false}
      />,
    );

    expect(screen.getByText(/definidas por um administrador/i)).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("com permissão: busca a prévia da triagem", async () => {
    render(
      <TriagemBlock
        ticket={ticket()}
        attachments={[]}
        onTriaged={() => {}}
        canTriage={true}
      />,
    );

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/tickets/ticket-1/triagem",
      ),
    );
    expect(screen.queryByText(/definidas por um administrador/i)).toBeNull();
  });

  it("chamado já triado: resumo visível para qualquer um", () => {
    render(
      <TriagemBlock
        ticket={ticket({ triageState: "READY", billable: false })}
        attachments={[]}
        onTriaged={() => {}}
        canTriage={false}
      />,
    );

    expect(screen.getByText(/Análise técnica|Faturável/i)).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
