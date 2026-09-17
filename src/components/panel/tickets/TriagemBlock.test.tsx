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

describe("TriagemBlock — evidências à vista de quem decide", () => {
  const anexo = {
    id: "anexo-1",
    fileName: "print-do-erro.png",
    mimeType: "image/png",
    size: 1536,
    createdAt: "2026-09-17T12:00:00.000Z",
    canPreview: true,
  };

  /** Prévia da triagem que o componente busca ao montar. */
  function comPrevia() {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        preview: {
          estimatePresetMinutes: [30, 60],
          hourlyRateCents: 10000,
          currentExposureCents: 0,
          limitCents: 500000,
        },
      }),
    });
  }

  it("mostra o anexo JUNTO do formulário, com nome e tamanho", async () => {
    comPrevia();
    render(
      <TriagemBlock
        ticket={ticket()}
        attachments={[anexo]}
        onTriaged={() => {}}
        canTriage
      />,
    );

    // A evidência precisa estar na mesma tela em que se decide complexidade,
    // estimativa e faturabilidade — não mais abaixo, exigindo rolagem.
    await waitFor(() =>
      expect(screen.getByText("print-do-erro.png")).toBeVisible(),
    );
    expect(screen.getByText(/1,5 MB|2 KB|1536 B|1 KB/)).toBeVisible();
    expect(screen.getByText(/Evidências enviadas/i)).toBeVisible();
  });

  it("o link de download aponta para a rota autorizada do ticket", async () => {
    comPrevia();
    render(
      <TriagemBlock
        ticket={ticket()}
        attachments={[anexo]}
        onTriaged={() => {}}
        canTriage
      />,
    );

    const link = await screen.findByRole("link", { name: /Baixar/ });
    // Quem autoriza é a rota; a tela só endereça pelo par ticket↔anexo.
    expect(link).toHaveAttribute(
      "href",
      "/api/painel/tickets/ticket-1/anexos/anexo-1/download",
    );
  });

  it("sem anexo, nada é desenhado — nem um bloco vazio", async () => {
    comPrevia();
    render(
      <TriagemBlock
        ticket={ticket()}
        attachments={[]}
        onTriaged={() => {}}
        canTriage
      />,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText(/Evidências enviadas/i)).toBeNull();
  });
});
