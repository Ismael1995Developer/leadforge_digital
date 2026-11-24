// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { SaasAdminOrganizationDetail } from "@backend/lib/saas-catalog/types";
import { OrganizacaoGestao } from "./OrganizacaoGestao";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const detail = {
  id: "org_1",
  name: "Oficina Teste",
  createdAt: "2026-11-01T00:00:00.000Z",
  calculatedAt: "2026-11-11T00:00:00.000Z",
  products: [
    {
      key: "leadforge_flow",
      name: "LeadForge Flow",
      offerVersion: {},
      promotions: [],
      packages: [],
      addons: [],
      rights: {
        modules: [
          {
            moduleKey: "flow.crm",
            limits: { openDeals: 10, users: 1 },
          },
        ],
      },
      rightsBlocked: null,
    },
  ],
} as unknown as SaasAdminOrganizationDetail;

const members = [
  {
    name: "Ana Titular",
    email: "ana@oficina.test",
    role: "owner",
    active: true,
    isOwner: true,
    joinedAt: "2026-11-01T00:00:00.000Z",
  },
  {
    name: "Beto Membro",
    email: "beto@oficina.test",
    role: "admin",
    active: false,
    isOwner: false,
    joinedAt: "2026-11-02T00:00:00.000Z",
  },
];
const history = {
  items: [
    {
      id: "h1",
      at: "2026-11-10T12:00:00.000Z",
      source: "grant",
      label: "Pacote concedido ou encerrado",
      actorName: "Master Teste",
    },
  ],
  page: 1,
  pageSize: 20,
  hasMore: false,
};

function stub(opts: { membersBody?: unknown; post?: number } = {}) {
  vi.stubGlobal("crypto", {
    randomUUID: () => "11111111-2222-3333-4444-555555555555",
  });
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      return {
        ok: (opts.post ?? 200) === 200,
        status: opts.post ?? 200,
        json: async () => ({ ok: true, created: true }),
      };
    }
    // `/isencao` (048.8) tem teste próprio; aqui devolve a organização sem isenção.
    if (String(url).includes("/isencao")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          productKey: "leadforge_flow",
          exempt: false,
          packageCode: null,
          periodEndsAt: null,
          reason: null,
          since: null,
          hasPaidSubscription: false,
          history: [],
        }),
      };
    }
    // `/cobrancas` (033.A7) tem teste próprio; aqui só não pode virar alerta.
    if (String(url).includes("/cobrancas")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ subscriptions: [] }),
      };
    }
    const body = String(url).includes("/membros")
      ? (opts.membersBody ?? members)
      : history;
    return { ok: true, status: 200, json: async () => body };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderIt = (onChanged = vi.fn()) =>
  render(
    <OrganizacaoGestao
      organizationId="org_1"
      detail={detail}
      onChanged={onChanged}
    />,
  );

describe("OrganizacaoGestao", () => {
  it("lista membros com titular e situação, e o histórico com autor", async () => {
    stub();
    renderIt();
    expect(await screen.findByText("Ana Titular")).toBeInTheDocument();
    expect(screen.getByText("Titular")).toBeInTheDocument();
    expect(screen.getByText("Inativo")).toBeInTheDocument();
    expect(
      await screen.findByText("Pacote concedido ou encerrado"),
    ).toBeInTheDocument();
    expect(screen.getByText(/Master Teste/)).toBeInTheDocument();
  });

  it("organização sem equipe mostra o estado vazio", async () => {
    stub({ membersBody: [] });
    renderIt();
    expect(
      await screen.findByText(/ainda não tem equipe própria/),
    ).toBeInTheDocument();
  });

  it("conceder pacote pede confirmação que nomeia a organização e envia só a intenção", async () => {
    const fetchMock = stub();
    const onChanged = vi.fn();
    renderIt(onChanged);
    fireEvent.click(
      await screen.findByRole("button", { name: "Revisar pacote" }),
    );
    expect(screen.getByText("Oficina Teste")).toBeInTheDocument();
    expect(screen.getByText(/Conceder o plano Plus/)).toBeInTheDocument();
    expect(screen.getByText(/não gera cobrança/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const post = fetchMock.mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(post[0]).toBe("/api/painel/saas/organizacoes/org_1/pacote");
    expect(JSON.parse(String(post[1]?.body))).toEqual({
      productKey: "leadforge_flow",
      packageCode: "plus",
      standing: "active",
      periodEndsAt: null,
    });
  });

  it("encerrar usa o botão destrutivo e conflito (409) não marca sucesso", async () => {
    stub({ post: 409 });
    const onChanged = vi.fn();
    renderIt(onChanged);
    fireEvent.change(await screen.findByLabelText("Situação"), {
      target: { value: "ended" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Revisar pacote" }));
    expect(screen.getByText(/Encerrar o plano Plus/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Nada foi alterado",
    );
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("somar cota exige quantidade e envia chave de idempotência", async () => {
    const fetchMock = stub();
    renderIt();
    fireEvent.change(await screen.findByLabelText("Tipo"), {
      target: { value: "add" },
    });
    const revisar = screen.getByRole("button", { name: "Revisar complemento" });
    expect(revisar).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Quantidade"), {
      target: { value: "5" },
    });
    fireEvent.click(revisar);
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([, i]) => i?.method === "POST")).toBe(
        true,
      ),
    );
    const post = fetchMock.mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(post[0]).toBe("/api/painel/saas/organizacoes/org_1/complemento");
    expect(JSON.parse(String(post[1]?.body))).toEqual({
      productKey: "leadforge_flow",
      moduleKey: "flow.crm",
      stack: "add",
      metric: "openDeals",
      amount: 5,
      idempotencyKey: "ui-11111111222233334444555555555555",
    });
  });
});
