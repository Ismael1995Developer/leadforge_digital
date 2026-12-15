// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { TicketOriginBlock } from "./TicketOriginBlock";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const att = (id: string, fileName: string, canPreview = false) => ({
  id,
  fileName,
  mimeType: "x",
  size: 2048,
  createdAt: "2026-11-10T10:00:00.000Z",
  canPreview,
});

function responde(ok: boolean, body: unknown = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok,
      status: ok ? 200 : 403,
      json: async () => body,
    }),
  );
}

describe("TicketOriginBlock", () => {
  it("mostra a descrição original COMPLETA, com quebras, e todos os anexos", async () => {
    const longa = `Linha 1\nLinha 2\n${"texto ".repeat(300)}`;
    responde(true, {
      ticket: {
        id: "t1",
        code: "MF-0001",
        subject: "Sistema fora do ar",
        description: longa,
        attachments: [
          att("a1", "erro.pdf"),
          att("a2", "contrato.docx"),
          att("a3", "planilha.xlsx"),
        ],
      },
    });
    render(<TicketOriginBlock ticketId="t1" ticketCode="MF-0001" />);

    const bloco = await screen.findByLabelText(
      /motivo da abertura do chamado/i,
    );
    expect(bloco).toHaveTextContent("Sistema fora do ar");
    expect(bloco.textContent).toContain(longa.trim());
    expect(screen.getByText("erro.pdf")).toBeInTheDocument();
    expect(screen.getByText("contrato.docx")).toBeInTheDocument();
    expect(screen.getByText("planilha.xlsx")).toBeInTheDocument();
    // Cada arquivo aponta para a rota autenticada, nunca para um caminho de disco.
    const baixar = screen.getAllByRole("link", { name: "Baixar" });
    expect(baixar).toHaveLength(3);
    expect(baixar[0]).toHaveAttribute(
      "href",
      "/api/painel/tickets/t1/anexos/a1/download",
    );
    // PDF ganha "Abrir" (nova aba); Word e Excel só baixam.
    const abrir = screen.getAllByRole("link", { name: "Abrir" });
    expect(abrir).toHaveLength(1);
    expect(abrir[0]).toHaveAttribute("target", "_blank");
    expect(abrir[0]).toHaveAttribute(
      "rel",
      expect.stringContaining("noopener"),
    );
  });

  it("chamado sem descrição avisa em vez de ficar em branco", async () => {
    responde(true, {
      ticket: {
        id: "t1",
        code: "MF-0002",
        subject: "Pedido",
        description: null,
        attachments: [],
      },
    });
    render(<TicketOriginBlock ticketId="t1" />);
    expect(
      await screen.findByText(/não informou uma descrição/i),
    ).toBeInTheDocument();
  });

  it("sem acesso ao chamado (403), o bloco some e a tarefa abre normal", async () => {
    responde(false);
    const { container } = render(<TicketOriginBlock ticketId="t1" />);
    await waitFor(() =>
      expect(screen.queryByLabelText(/carregando/i)).not.toBeInTheDocument(),
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("entrega o chamado lido a quem monta o bloco; sem acesso, não chama", async () => {
    const ticket = {
      id: "t1",
      code: "MF-0003",
      subject: "Pedido",
      description: "x",
      attachments: [],
      estimatedMinutes: 90,
    };
    responde(true, { ticket });
    const onTicketLoaded = vi.fn();
    render(<TicketOriginBlock ticketId="t1" onTicketLoaded={onTicketLoaded} />);
    await waitFor(() => expect(onTicketLoaded).toHaveBeenCalledWith(ticket));
    cleanup();

    responde(false);
    const semAcesso = vi.fn();
    const { container } = render(
      <TicketOriginBlock ticketId="t1" onTicketLoaded={semAcesso} />,
    );
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(semAcesso).not.toHaveBeenCalled();
  });
});
