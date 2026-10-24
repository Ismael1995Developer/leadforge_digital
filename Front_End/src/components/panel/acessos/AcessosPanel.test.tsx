// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
} from "@testing-library/react";
import { AcessosPanel } from "./AcessosPanel";
import { getSpace } from "@backend/lib/spaces/config";
import type { AccessDTO } from "@backend/lib/acessos/types";

function acesso(overrides: Partial<AccessDTO>): AccessDTO {
  return {
    id: "a",
    platform: "Bling",
    identifier: null,
    holder: null,
    url: null,
    clientId: null,
    clientName: null,
    status: "ACTIVE",
    hasPassword: false,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    deletedAt: null,
    ...overrides,
  } as AccessDTO;
}

const ACESSOS = [
  acesso({
    id: "1",
    platform: "B2B Itália",
    identifier: "suporte@myfamilybrasil.com",
    holder: "Suporte",
    hasPassword: true,
  }),
  acesso({
    id: "2",
    platform: "Bling Fortaleza - Francisco Ribeiro",
    identifier: "francisco@myfamilyfort",
    clientId: "c1",
    clientName: "MyFamily Fortaleza",
  }),
  acesso({
    id: "3",
    platform: "Meta Ads",
    status: "PENDING",
    clientId: "c2",
    clientName: "MyFamily Guarulhos",
  }),
];

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        accesses: ACESSOS,
        stats: { total: 3, active: 2, pending: 1 },
      }),
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function renderPanel() {
  render(<AcessosPanel space={getSpace("marketing")} />);
  await screen.findByText("B2B Itália");
}

function linhas() {
  return screen.getAllByRole("row").slice(1); // sem o cabeçalho
}

describe("AcessosPanel — filtros", () => {
  it("busca ignora acento e mostra 'Mostrando X de Y'", async () => {
    await renderPanel();
    expect(linhas()).toHaveLength(3);

    fireEvent.change(
      screen.getByLabelText("Buscar plataforma, login, titular ou cliente"),
      { target: { value: "italia" } },
    );

    expect(linhas()).toHaveLength(1);
    expect(within(linhas()[0]).getByText("B2B Itália")).toBeInTheDocument();
    expect(screen.getByText("Mostrando 1 de 3")).toBeInTheDocument();
  });

  it("card Pendentes filtra os em resolução; Total volta a todas", async () => {
    await renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /Pendentes/ }));
    expect(linhas()).toHaveLength(1);
    expect(within(linhas()[0]).getByText("Meta Ads")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Total/ }));
    expect(linhas()).toHaveLength(3);
  });

  it("filtro de cliente usa os clientes da lista; Limpar filtros restaura", async () => {
    await renderPanel();

    fireEvent.change(screen.getByLabelText("Filtrar por cliente"), {
      target: { value: "c1" },
    });
    expect(linhas()).toHaveLength(1);
    expect(
      within(linhas()[0]).getByText("Bling Fortaleza - Francisco Ribeiro"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getAllByText("Limpar filtros")[0]);
    expect(linhas()).toHaveLength(3);
  });

  it("filtro sem resultado mostra o aviso, não a tela de cofre vazio", async () => {
    await renderPanel();

    fireEvent.change(
      screen.getByLabelText("Buscar plataforma, login, titular ou cliente"),
      { target: { value: "nada-a-ver" } },
    );

    expect(
      screen.getByText("Nenhum acesso com esses filtros."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Nenhum acesso\. Cadastre/)).toBeNull();
  });
});
