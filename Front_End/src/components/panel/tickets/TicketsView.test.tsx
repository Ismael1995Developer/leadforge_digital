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

vi.mock("./TicketsQueueTab", () => ({
  TicketsQueueTab: ({ onSelect }: { onSelect: (id: string) => void }) => (
    <button type="button" onClick={() => onSelect("queue-ticket")}>
      Abrir item da fila
    </button>
  ),
}));

vi.mock("./TicketDetailModal", () => ({
  TicketDetailModal: ({ ticket }: { ticket: { code: string } }) => (
    <div>Detalhe {ticket.code}</div>
  ),
}));

import { getSpace } from "@backend/lib/spaces/config";
import { TicketsView } from "./TicketsView";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation((url: string) => {
    if (url === "/api/painel/tickets/queue-ticket") {
      return Promise.resolve({
        ok: true,
        json: async () => ({ ticket: { id: "queue-ticket", code: "MF-77" } }),
      });
    }
    return Promise.resolve({
      ok: true,
      json: async () => ({
        tickets: [],
        stats: { active: 0, open: 0, resolved: 0, total: 0 },
      }),
    });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TicketsView — integração da aba Fila", () => {
  it("abre a aba existente e busca o detalhe selecionado pela API protegida", async () => {
    render(
      <TicketsView space={getSpace("myfamily")} isAdmin publicPath={null} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Fila" }));
    fireEvent.click(screen.getByRole("button", { name: "Abrir item da fila" }));

    expect(await screen.findByText("Detalhe MF-77")).toBeVisible();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/tickets/queue-ticket",
      ),
    );
  });
});
