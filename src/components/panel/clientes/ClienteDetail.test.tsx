// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  cleanup,
} from "@testing-library/react";
import { ClienteDetail } from "./ClienteDetail";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

let fetchMock: ReturnType<typeof vi.fn>;

const CLIENT = {
  id: "client-1",
  companyName: "Cliente de Teste",
  contactName: null,
  whatsapp: null,
  email: null,
  website: null,
  instagram: null,
  facebook: null,
  segment: null,
  status: "ACTIVE",
  startDate: null,
  notes: null,
  personType: null,
  cpfCnpj: null,
  zipCode: null,
  streetName: null,
  streetNumber: null,
  complement: null,
  neighborhood: null,
  city: null,
  state: null,
  billingBlocked: false,
  billingBlockedAt: null,
  strategic: false,
  caseImagePath: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  deletedAt: null,
};

const COMERCIAL_OVERVIEW_RESPONSE = {
  overview: {
    client: {
      id: "client-1",
      status: "ACTIVE",
      billingBlocked: false,
      billingBlockedAt: null,
    },
    deal: { current: null, kind: null },
    proposal: { current: null, ambiguous: false },
    contract: { current: null },
    financeiro: {
      emAberto: 0,
      vencido: 0,
      pagoAcumulado: 0,
      proximaCobranca: null,
    },
    operacional: { tasksAbertas: 0, proximaTask: null, meeting: null },
  },
};

const EMPTY_PAGE = { items: [], page: 1, pageSize: 20, total: 0 };

function mockFetchImplementation() {
  fetchMock.mockImplementation(async (url: string) => {
    if (url === "/api/painel/clientes/client-1") {
      return { ok: true, status: 200, json: async () => ({ client: CLIENT }) };
    }
    if (url.includes("/comercial?section=overview")) {
      return {
        ok: true,
        status: 200,
        json: async () => COMERCIAL_OVERVIEW_RESPONSE,
      };
    }
    if (url.includes("/comercial?section=tasks")) {
      return { ok: true, status: 200, json: async () => EMPTY_PAGE };
    }
    if (url.includes("/comercial?section=meetings")) {
      return { ok: true, status: 200, json: async () => EMPTY_PAGE };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  });
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  mockFetchImplementation();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function comercialCalls() {
  return fetchMock.mock.calls
    .map((c) => c[0] as string)
    .filter((url) => url.includes("/comercial"));
}

describe("ClienteDetail — tabs Comercial/Tarefas/Reuniões (correção pós-#296, item 13)", () => {
  it("A) marketing (showCrm=true): tabs Comercial/Tarefas/Reuniões aparecem", async () => {
    render(<ClienteDetail id="client-1" segments={[]} spaceId="marketing" />);
    await waitFor(() =>
      expect(screen.getByText("Cliente de Teste")).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: "Comercial" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tarefas" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Reuniões" }),
    ).toBeInTheDocument();
  });

  // `solar` cumpria este papel até os Spaces operacionais passarem a dispor
  // de todos os módulos; `particular` (Space Pessoal, exceção da regra) é
  // agora o único sem CRM, e é ele que prova o gate.
  it("B) particular (showCrm=false): tabs novas NÃO aparecem", async () => {
    render(<ClienteDetail id="client-1" segments={[]} spaceId="particular" />);
    await waitFor(() =>
      expect(screen.getByText("Cliente de Teste")).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: "Comercial" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Tarefas" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reuniões" }),
    ).not.toBeInTheDocument();
  });

  it("C) sem abrir Comercial/Tarefas/Reuniões → nenhuma request /comercial é feita", async () => {
    render(<ClienteDetail id="client-1" segments={[]} spaceId="marketing" />);
    await waitFor(() =>
      expect(screen.getByText("Cliente de Teste")).toBeInTheDocument(),
    );
    expect(comercialCalls()).toHaveLength(0);
  });

  it("D) 1ª abertura de Comercial dispara a request; trocar pra Dados e voltar NÃO refaz", async () => {
    render(<ClienteDetail id="client-1" segments={[]} spaceId="marketing" />);
    await waitFor(() =>
      expect(screen.getByText("Cliente de Teste")).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Comercial" }));
    await waitFor(() => expect(comercialCalls().length).toBeGreaterThan(0));
    const callsAfterFirstOpen = comercialCalls().length;

    fireEvent.click(screen.getByRole("button", { name: "Dados" }));
    fireEvent.click(screen.getByRole("button", { name: "Comercial" }));
    // Dá um instante pra qualquer efeito indevido de refetch rodar.
    await new Promise((r) => setTimeout(r, 20));
    expect(comercialCalls().length).toBe(callsAfterFirstOpen);
  });
});
