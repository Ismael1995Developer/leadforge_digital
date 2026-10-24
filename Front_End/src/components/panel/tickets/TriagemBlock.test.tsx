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
import { TriagemBlock } from "./TriagemBlock";
import type { TicketDTO } from "@backend/lib/tickets/types";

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

describe("TriagemBlock — o que o aprovador respondeu", () => {
  const decidido = {
    triageState: "DEFERRED" as const,
    billable: true,
    clientDecisionAt: "2026-09-21T15:30:00.000Z",
    decidedByApproverEmail: "diretor@cliente.test",
    decisionReason: "Sem orçamento neste mês; retomar no próximo trimestre.",
    // 03:00 UTC = 00:00 em São Paulo — o dia 1º, não 30/11.
    deferredUntil: "2026-12-01T03:00:00.000Z",
  };

  it("adiado: mostra a data, o motivo e quem decidiu", () => {
    render(
      <TriagemBlock
        ticket={ticket(decidido)}
        attachments={[]}
        onTriaged={() => {}}
        canTriage={false}
      />,
    );

    expect(screen.getByText("Adiado até")).toBeVisible();
    expect(screen.getByText("01/12/2026")).toBeVisible();
    expect(screen.getByText(/Sem orçamento neste mês/)).toBeVisible();
    expect(screen.getByText("diretor@cliente.test")).toBeVisible();
  });

  it("recusado: mostra o motivo, mas NÃO inventa data de adiamento", () => {
    render(
      <TriagemBlock
        ticket={ticket({
          ...decidido,
          triageState: "REJECTED",
          deferredUntil: null,
          decisionReason: "Valor acima do orçamento deste mês.",
        })}
        attachments={[]}
        onTriaged={() => {}}
        canTriage={false}
      />,
    );

    expect(screen.getByText(/Valor acima do orçamento/)).toBeVisible();
    expect(screen.queryByText("Adiado até")).not.toBeInTheDocument();
  });

  it("encaminhado ao secundário: a equipe vê quando aconteceu", () => {
    render(
      <TriagemBlock
        ticket={ticket({
          triageState: "AWAITING_CLIENT_APPROVAL",
          billable: true,
          approvalEscalatedAt: "2026-09-21T18:00:00.000Z",
        })}
        attachments={[]}
        onTriaged={() => {}}
        canTriage={false}
      />,
    );

    expect(screen.getByText("Encaminhado ao 2º aprovador")).toBeVisible();
    // Ainda sem resposta: nada de "Resposta do aprovador" inventada.
    expect(screen.queryByText("Resposta do aprovador")).not.toBeInTheDocument();
  });

  it("sem decisão nenhuma, o bloco de resposta nem aparece", () => {
    render(
      <TriagemBlock
        ticket={ticket({ triageState: "READY", billable: false })}
        attachments={[]}
        onTriaged={() => {}}
        canTriage={false}
      />,
    );
    expect(screen.queryByText("Resposta do aprovador")).not.toBeInTheDocument();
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

describe("TriagemBlock — cliente do chamado", () => {
  const previa = {
    preview: {
      estimatePresetMinutes: [30, 60],
      hourlyRateCents: 10000,
      currentExposureCents: 0,
      limitCents: 500000,
    },
  };

  function comClientes(clientLink: Record<string, unknown>) {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return { ok: true, json: async () => ({ emailSent: true }) };
      }
      if (url.endsWith("/cliente")) {
        return { ok: true, json: async () => ({ clientLink }) };
      }
      return { ok: true, json: async () => previa };
    });
  }

  const unicoCliente = {
    enabled: true,
    currentClientId: null,
    suggestedClientId: "c-1",
    options: [{ id: "c-1", companyName: "MyFamily Brasil", active: true }],
    lockedReason: null,
  };

  it("pré-seleciona o único cliente e o envia junto da triagem", async () => {
    comClientes(unicoCliente);
    const onTriaged = vi.fn();
    render(
      <TriagemBlock
        ticket={ticket()}
        attachments={[]}
        onTriaged={onTriaged}
        canTriage
      />,
    );

    const select = await screen.findByLabelText(/^Cliente/);
    expect(select).toHaveValue("c-1");

    fireEvent.click(screen.getByRole("button", { name: "Não faturável" }));
    fireEvent.change(screen.getByLabelText(/Análise técnica/), {
      target: { value: "Ajustar o item da lista no SharePoint." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Concluir triagem/ }));

    await waitFor(() => expect(onTriaged).toHaveBeenCalled());
    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === "POST",
    );
    expect(JSON.parse((post?.[1] as RequestInit).body as string)).toMatchObject(
      { clientId: "c-1" },
    );
  });

  it("escolher 'Sem cliente' envia null e avisa que as horas ficam fora do fechamento", async () => {
    comClientes(unicoCliente);
    render(
      <TriagemBlock
        ticket={ticket()}
        attachments={[]}
        onTriaged={() => {}}
        canTriage
      />,
    );

    const select = await screen.findByLabelText(/^Cliente/);
    fireEvent.change(select, { target: { value: "" } });
    expect(screen.getByText(/não entram no fechamento mensal/)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Não faturável" }));
    fireEvent.change(screen.getByLabelText(/Análise técnica/), {
      target: { value: "Ajustar o item da lista no SharePoint." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Concluir triagem/ }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([, init]) => (init as RequestInit | undefined)?.method === "POST",
        ),
      ).toBe(true),
    );
    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === "POST",
    );
    expect(
      JSON.parse((post?.[1] as RequestInit).body as string).clientId,
    ).toBeNull();
  });

  it("espaço sem carteira de clientes: o campo nem aparece", async () => {
    comClientes({ ...unicoCliente, enabled: false, options: [] });
    render(
      <TriagemBlock
        ticket={ticket()}
        attachments={[]}
        onTriaged={() => {}}
        canTriage
      />,
    );

    await screen.findByLabelText(/Análise técnica/);
    expect(screen.queryByLabelText(/^Cliente/)).toBeNull();
  });
});
