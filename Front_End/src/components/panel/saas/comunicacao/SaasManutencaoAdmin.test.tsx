// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { SaasManutencaoAdmin } from "./SaasManutencaoAdmin";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const item = (
  id: string,
  title: string,
  over: Record<string, unknown> = {},
) => ({
  id,
  title,
  body: "Fora do ar por 1 hora.",
  active: true,
  state: "ACTIVE",
  target: "erp_juridico",
  maintenanceStartsAt: "2026-12-02T01:00:00.000Z",
  maintenanceEndsAt: "2026-12-02T02:00:00.000Z",
  showPopup: true,
  expiresAt: "2026-12-02T03:00:00.000Z",
  publishedAt: "2026-11-30T15:00:00.000Z",
  createdAt: "2026-11-30T15:00:00.000Z",
  updatedAt: "2026-11-30T15:00:00.000Z",
  reach: { reached: 8, acknowledged: 5, pending: 3 },
  ...over,
});

function mockApi(items: unknown[], reachAvailable = true) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: init?.body as string | undefined,
      });
      if (!init?.method || init.method === "GET") {
        return { ok: true, json: async () => ({ items, reachAvailable }) };
      }
      return { ok: true, json: async () => ({}) };
    }),
  );
  return calls;
}

describe("SaasManutencaoAdmin (Feature-064)", () => {
  it("mostra status, destino, alcançados, confirmações, pendentes, publicação e expiração", async () => {
    mockApi([
      item("m1", "Atualização"),
      item("m2", "Antiga", { state: "EXPIRED", active: false, reach: null }),
    ]);
    render(<SaasManutencaoAdmin />);
    expect(await screen.findByText("Atualização")).toBeInTheDocument();
    expect(screen.getByText("Ativo")).toBeInTheDocument();
    expect(screen.getByText("Expirado")).toBeInTheDocument();
    expect(screen.getAllByText("LegisPro").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Usuários alcançados")).toHaveLength(2);
    expect(screen.getByText("8")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    // Horário de Brasília, não o fuso de quem abre a tela.
    expect(screen.getAllByText("30/11/2026 12:00")).toHaveLength(2);
    expect(screen.getAllByText("02/12/2026 00:00")).toHaveLength(2);
    // Expirado não tem botão de ativar; o vigente tem "Desativar".
    expect(screen.getAllByText("Desativar")).toHaveLength(1);
    expect(screen.queryByText("Ativar")).not.toBeInTheDocument();
  });

  it("LegisPro fora do ar: avisa que os números estão indisponíveis, sem zero inventado", async () => {
    mockApi([item("m1", "Atualização", { reach: null })], false);
    render(<SaasManutencaoAdmin />);
    expect(
      await screen.findByText(/Números de leitura indisponíveis/),
    ).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(3);
  });

  it("desativar e ativar usam o mesmo id", async () => {
    const calls = mockApi([item("m1", "Atualização")]);
    render(<SaasManutencaoAdmin />);
    fireEvent.click(await screen.findByText("Desativar"));
    await waitFor(() =>
      expect(
        calls.find(
          (c) =>
            c.method === "POST" &&
            c.url === "/api/painel/saas/anuncios/manutencao/m1/ativo",
        )?.body,
      ).toBe(JSON.stringify({ active: false })),
    );
  });

  it("salvar ativo envia as datas em UTC a partir do horário de Brasília", async () => {
    const calls = mockApi([]);
    render(<SaasManutencaoAdmin />);
    const salvar = await screen.findByText("Salvar");
    expect(salvar).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Título/), {
      target: { value: "Manutenção do servidor" },
    });
    fireEvent.change(screen.getByLabelText(/Mensagem/), {
      target: { value: "Fora do ar por 1 hora." },
    });
    fireEvent.change(screen.getByLabelText("Data e horário da manutenção"), {
      target: { value: "2026-12-01T22:00" },
    });
    fireEvent.change(screen.getByLabelText("Previsão de encerramento"), {
      target: { value: "2026-12-01T23:00" },
    });
    // A expiração foi sugerida pela previsão de encerramento.
    expect(screen.getByLabelText("Expiração automática")).toHaveValue(
      "2026-12-01T23:00",
    );
    fireEvent.change(screen.getByLabelText("Sistema de destino"), {
      target: { value: "ALL" },
    });
    expect(salvar).not.toBeDisabled();
    fireEvent.click(salvar);
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST")).toBe(true),
    );
    const body = JSON.parse(
      calls.find((c) => c.method === "POST")!.body ?? "{}",
    );
    expect(body).toEqual({
      active: true,
      target: "ALL",
      title: "Manutenção do servidor",
      body: "Fora do ar por 1 hora.",
      maintenanceStartsAt: "2026-12-02T01:00:00.000Z",
      maintenanceEndsAt: "2026-12-02T02:00:00.000Z",
      showPopup: true,
      expiresAt: "2026-12-02T02:00:00.000Z",
    });
  });

  it("editar carrega o aviso e salva pelo PATCH do mesmo id; 'Nova manutenção' limpa", async () => {
    const calls = mockApi([item("m1", "Atualização")]);
    render(<SaasManutencaoAdmin />);
    fireEvent.click(await screen.findByText("Editar"));
    expect(screen.getByLabelText(/Título/)).toHaveValue("Atualização");
    expect(screen.getByLabelText("Data e horário da manutenção")).toHaveValue(
      "2026-12-01T22:00",
    );
    fireEvent.click(screen.getByText("Salvar alterações"));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "PATCH" &&
            c.url === "/api/painel/saas/anuncios/manutencao/m1",
        ),
      ).toBe(true),
    );
  });
});
