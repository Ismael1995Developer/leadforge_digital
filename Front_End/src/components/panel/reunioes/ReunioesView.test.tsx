// @vitest-environment jsdom
/**
 * Listagem de Reuniões — cobre só o que mudou nesta entrega (badge
 * "Cancelada" distinguindo uma reunião cancelada de uma normalmente
 * encerrada na mesma seção "Encerradas"); o resto da tela é regressão do
 * fluxo já existente, sem relação com "Cancelar reunião".
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { ReunioesView } from "./ReunioesView";
import type { MeetingDTO } from "@backend/lib/reunioes/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";

const SPACE = {
  id: "myfamily",
  name: "MyFamily",
  accent: { badge: "from-emerald-500 to-emerald-400" },
} as unknown as SpaceConfig;

function makeMeeting(overrides: Partial<MeetingDTO>): MeetingDTO {
  return {
    id: "m1",
    tenantId: "leadforge",
    space: "myfamily",
    taskId: "task1",
    templateRef: "tpl1",
    title: "Reunião",
    status: "ENDED",
    answers: [],
    items: [],
    notes: null,
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    durationSeconds: 60,
    createdById: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
    ...overrides,
  } as MeetingDTO;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ReunioesView — badge de reunião cancelada", () => {
  it("mostra 'Cancelada' na reunião CANCELLED e nenhum badge na ENDED, ambas em 'Encerradas'", async () => {
    const meetings = [
      makeMeeting({
        id: "m-ended",
        title: "Reunião encerrada",
        status: "ENDED",
      }),
      makeMeeting({
        id: "m-cancelled",
        title: "Reunião cancelada",
        status: "CANCELLED",
      }),
    ];
    const fetchMock = vi.fn((url: string) => {
      if (url === "/api/painel/reunioes") {
        return Promise.resolve({ ok: true, json: async () => ({ meetings }) });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({ templates: [] }),
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<ReunioesView space={SPACE} />);

    await waitFor(() =>
      expect(screen.getByText("Reunião encerrada")).toBeInTheDocument(),
    );
    expect(screen.getByText("Reunião cancelada")).toBeInTheDocument();

    expect(screen.getByText("Cancelada")).toBeInTheDocument();
    // Só uma reunião (a cancelada) tem o badge.
    expect(screen.getAllByText("Cancelada")).toHaveLength(1);

    const cancelledRow = screen.getByText("Reunião cancelada").closest("li")!;
    expect(cancelledRow).toContainElement(screen.getByText("Cancelada"));
    const endedRow = screen.getByText("Reunião encerrada").closest("li")!;
    expect(endedRow).not.toContainElement(screen.getByText("Cancelada"));
  });
});
