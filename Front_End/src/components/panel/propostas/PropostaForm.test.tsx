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
import { PropostaForm } from "./PropostaForm";
import type { ProposalDTO } from "@backend/lib/propostas/types";

let fetchMock: ReturnType<typeof vi.fn>;

const SERVICES = [
  {
    id: "meta-ads",
    name: "Gestão Meta Ads",
    idealPrice: 700,
    minPrice: null,
    description: "Gestão de tráfego pago",
    type: "RECURRING",
  },
  {
    id: "social-media",
    name: "Social Media",
    idealPrice: 600,
    minPrice: null,
    description: "Gestão de redes sociais",
    type: "RECURRING",
  },
  {
    id: "setup",
    name: "Setup",
    idealPrice: 400,
    minPrice: null,
    description: "Implantação inicial",
    type: "ONE_OFF",
  },
  {
    id: "recurring-330",
    name: "Recorrente 330",
    idealPrice: 330,
    minPrice: null,
    description: "Serviço mensal",
    type: "RECURRING",
  },
  {
    id: "setup-900",
    name: "Setup 900",
    idealPrice: 900,
    minPrice: null,
    description: "Implantação",
    type: "ONE_OFF",
  },
];

function mockFetchImplementation() {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/painel/clientes")) {
      return { ok: true, json: async () => ({ clients: [] }) };
    }
    if (url === "/api/painel/crm") {
      return { ok: true, json: async () => ({ board: { columns: {} } }) };
    }
    if (url === "/api/painel/servicos") {
      return { ok: true, json: async () => ({ services: SERVICES }) };
    }
    if (url === "/api/painel/combos") {
      return { ok: true, json: async () => ({ combos: [] }) };
    }
    if (url === "/api/painel/propostas") {
      return {
        ok: true,
        json: async () => ({ proposal: { id: "prop-1" } }),
      };
    }
    return { ok: true, json: async () => ({}) };
  });
}

async function waitForCatalogLoaded() {
  // Esperar só a CHAMADA do fetch não basta: `fetchMock` registra a chamada
  // de forma síncrona, antes da promise (fetch → .json() → setServices)
  // terminar de resolver — em máquinas/CI mais lentos, `waitFor` podia
  // "passar" no 1º poll com o catálogo ainda vazio, fazendo `pickCatalogItem`
  // não achar o serviço e cair no fallback (price: 0). Esperar a opção de
  // verdade aparecer no <select> garante que o estado já comitou.
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/painel/servicos");
    // getAllBy (não getBy): testes com várias linhas repetem o mesmo
    // <select> de catálogo, então a opção "Gestão Meta Ads" pode aparecer
    // mais de uma vez — só precisamos confirmar que existe PELO MENOS uma
    // (ou seja, que o catálogo já comitou no estado). Regex, não string
    // exata: a opção real inclui o preço formatado como sufixo
    // ("Gestão Meta Ads — R$ 700,00").
    expect(screen.getAllByText(/Gestão Meta Ads/).length).toBeGreaterThan(0);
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
  vi.restoreAllMocks();
});

function pickServiceInLine(selectEl: HTMLElement, value: string) {
  fireEvent.change(selectEl, { target: { value } });
}

describe("PropostaForm — construtor de serviços (Fase 9)", () => {
  it("começa com 1 linha vazia na criação", async () => {
    render(<PropostaForm onSuccess={vi.fn()} onCancel={vi.fn()} />);
    await waitForCatalogLoaded();

    expect(screen.getByText("Serviço 1")).toBeInTheDocument();
    expect(screen.queryByText("Serviço 2")).not.toBeInTheDocument();
  });

  it("+ Adicionar serviço acrescenta uma nova linha; Remover tira", async () => {
    render(<PropostaForm onSuccess={vi.fn()} onCancel={vi.fn()} />);
    await waitForCatalogLoaded();

    fireEvent.click(screen.getByRole("button", { name: "Adicionar serviço" }));
    fireEvent.click(screen.getByRole("button", { name: "Adicionar serviço" }));
    expect(screen.getByText("Serviço 3")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Remover serviço 3"));
    expect(screen.queryByText("Serviço 3")).not.toBeInTheDocument();
    expect(screen.getByText("Serviço 2")).toBeInTheDocument();
  });

  it("escolher um serviço no catálogo preenche preço/descrição/cobrança automaticamente", async () => {
    render(<PropostaForm onSuccess={vi.fn()} onCancel={vi.fn()} />);
    await waitForCatalogLoaded();

    const select = screen.getByLabelText("Serviço") as HTMLSelectElement;
    pickServiceInLine(select, "service:meta-ads");

    expect(
      (screen.getByLabelText("Valor (R$)") as HTMLInputElement).value,
    ).toBe("700");
    expect((screen.getByLabelText("Descrição") as HTMLInputElement).value).toBe(
      "Gestão de tráfego pago",
    );
    expect((screen.getByLabelText("Cobrança") as HTMLSelectElement).value).toBe(
      "RECURRING",
    );
  });

  it("resumo mostra Recorrente/Avulso/Total inicial somando as linhas certas (exemplo do briefing)", async () => {
    render(<PropostaForm onSuccess={vi.fn()} onCancel={vi.fn()} />);
    await waitForCatalogLoaded();

    pickServiceInLine(
      screen.getByLabelText("Serviço") as HTMLSelectElement,
      "service:meta-ads",
    );
    fireEvent.click(screen.getByRole("button", { name: "Adicionar serviço" }));
    const selects = screen.getAllByLabelText("Serviço") as HTMLSelectElement[];
    pickServiceInLine(selects[1], "service:social-media");
    fireEvent.click(screen.getByRole("button", { name: "Adicionar serviço" }));
    const selects2 = screen.getAllByLabelText("Serviço") as HTMLSelectElement[];
    pickServiceInLine(selects2[2], "service:setup");

    await waitFor(() => {
      expect(screen.getByText("R$ 1.300,00/mês")).toBeInTheDocument();
    });
    expect(screen.getByText("R$ 400,00")).toBeInTheDocument();
    expect(screen.getByText("R$ 1.700,00")).toBeInTheDocument();
  });

  it("envia items (não serviceIds/comboIds) com quantity/price/billingType — 3 serviços recorrente+avulso", async () => {
    const onSuccess = vi.fn();
    render(<PropostaForm onSuccess={onSuccess} onCancel={vi.fn()} />);
    await waitForCatalogLoaded();

    fireEvent.change(screen.getByLabelText("Título da proposta *"), {
      target: { value: "Proposta de teste" },
    });
    pickServiceInLine(
      screen.getByLabelText("Serviço") as HTMLSelectElement,
      "service:meta-ads",
    );
    fireEvent.click(screen.getByRole("button", { name: "Adicionar serviço" }));
    let selects = screen.getAllByLabelText("Serviço") as HTMLSelectElement[];
    pickServiceInLine(selects[1], "service:social-media");
    fireEvent.click(screen.getByRole("button", { name: "Adicionar serviço" }));
    selects = screen.getAllByLabelText("Serviço") as HTMLSelectElement[];
    pickServiceInLine(selects[2], "service:setup");

    fireEvent.click(screen.getByRole("button", { name: "Gerar proposta" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/painel/propostas",
    );
    const body = JSON.parse(call![1].body);
    expect(body).not.toHaveProperty("serviceIds");
    expect(body).not.toHaveProperty("comboIds");
    expect(body.items).toHaveLength(3);
    expect(body.items[0]).toMatchObject({
      kind: "service",
      refId: "meta-ads",
      quantity: 1,
      price: 700,
      billingType: "RECURRING",
    });
    expect(body.items[2]).toMatchObject({
      refId: "setup",
      billingType: "ONE_TIME",
      price: 400,
    });
  });

  it("editando uma proposta com 3 itens existentes, mostra as 3 linhas (não só a primeira)", async () => {
    const initial: ProposalDTO = {
      id: "prop-1",
      tenantId: "leadforge",
      space: "marketing",
      clientId: null,
      dealId: null,
      shareToken: null,
      title: "Proposta existente",
      items: [
        {
          kind: "service",
          refId: "meta-ads",
          name: "Gestão Meta Ads",
          price: 700,
          billingType: "RECURRING",
          description: "Gestão de tráfego pago",
        },
        {
          kind: "service",
          refId: "social-media",
          name: "Social Media",
          price: 600,
          billingType: "RECURRING",
          description: "Gestão de redes sociais",
        },
        {
          kind: "service",
          refId: "setup",
          name: "Setup",
          price: 400,
          billingType: "ONE_TIME",
          description: "Implantação inicial",
        },
      ],
      discount: null,
      billingCadence: null,
      total: 1300,
      status: "DRAFT",
      validUntil: null,
      notes: null,
      calculationSnapshot: null,
      requiresApproval: false,
      approvedById: null,
      approvedAt: null,
      version: 1,
      acceptedAt: null,
      acceptedIp: null,
      acceptedUserAgent: null,
      acceptedVersion: null,
      paymentMethod: null,
      realizedHours: null,
      realizedCost: null,
      isCurrent: false,
      createdById: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      deletedAt: null,
    };

    render(
      <PropostaForm initial={initial} onSuccess={vi.fn()} onCancel={vi.fn()} />,
    );
    await waitForCatalogLoaded();

    expect(screen.getByText("Serviço 1")).toBeInTheDocument();
    expect(screen.getByText("Serviço 2")).toBeInTheDocument();
    expect(screen.getByText("Serviço 3")).toBeInTheDocument();
    const selects = screen.getAllByLabelText("Serviço") as HTMLSelectElement[];
    expect(selects.map((s) => s.value)).toEqual([
      "service:meta-ads",
      "service:social-media",
      "service:setup",
    ]);
  });

  it("remover todas as linhas e tentar salvar mostra o erro do backend (pelo menos 1 serviço)", async () => {
    render(<PropostaForm onSuccess={vi.fn()} onCancel={vi.fn()} />);
    await waitForCatalogLoaded();

    fireEvent.change(screen.getByLabelText("Título da proposta *"), {
      target: { value: "Proposta sem serviço" },
    });
    fireEvent.click(screen.getByLabelText("Remover serviço 1"));
    fireEvent.click(screen.getByRole("button", { name: "Gerar proposta" }));

    expect(
      await screen.findByText("Adicione pelo menos um serviço"),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.find(([url]) => url === "/api/painel/propostas"),
    ).toBeUndefined();
  });

  it("cria proposta v2 com R$330 + R$900/3, mostra M1/M2/M3 de R$630 e persiste bps", async () => {
    const onSuccess = vi.fn();
    render(<PropostaForm onSuccess={onSuccess} onCancel={vi.fn()} />);
    await waitForCatalogLoaded();

    fireEvent.change(screen.getByLabelText("Título da proposta *"), {
      target: { value: "Plano comercial v2" },
    });
    pickServiceInLine(
      screen.getByLabelText("Serviço") as HTMLSelectElement,
      "service:recurring-330",
    );
    fireEvent.click(screen.getByRole("button", { name: "Adicionar serviço" }));
    pickServiceInLine(
      screen.getAllByLabelText("Serviço")[1],
      "service:setup-900",
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Usar condições comerciais v2" }),
    );
    fireEvent.click(
      screen.getByRole("radio", { name: "Distribuir durante o contrato" }),
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Conceder desconto no Pix" }),
    );
    fireEvent.change(screen.getByLabelText("Desconto Pix (%)"), {
      target: { value: "7.5" },
    });

    expect(screen.getAllByText("R$ 630,00")).toHaveLength(3);
    expect(screen.getByText("R$ 1.890,00")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Gerar proposta" }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/painel/propostas",
    );
    const body = JSON.parse(call![1].body);
    expect(body).toMatchObject({
      billingPlanVersion: 2,
      contractTermMonths: 3,
      recurringCadenceMonths: 1,
      setupInstallmentCount: 3,
      setupInstallmentCadenceMonths: 1,
      commercialTermsSnapshot: {
        paymentMethods: { pix: { enabled: true, discountBps: 750 } },
      },
    });
    expect(body).not.toHaveProperty("billingPlan");
  });

  it("v2 rejeita nenhum método e parcelamento além da vigência", async () => {
    render(<PropostaForm onSuccess={vi.fn()} onCancel={vi.fn()} />);
    await waitForCatalogLoaded();
    fireEvent.change(screen.getByLabelText("Título da proposta *"), {
      target: { value: "Plano inválido" },
    });
    pickServiceInLine(
      screen.getByLabelText("Serviço") as HTMLSelectElement,
      "service:setup-900",
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Usar condições comerciais v2" }),
    );
    fireEvent.click(
      screen.getByRole("radio", { name: "Distribuir durante o contrato" }),
    );
    fireEvent.change(screen.getByLabelText("Intervalo entre cobranças"), {
      target: { value: "2" },
    });
    expect(
      screen.getByText(
        "O parcelamento do setup ultrapassa o prazo do contrato",
      ),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Intervalo entre cobranças"), {
      target: { value: "1" },
    });

    fireEvent.click(screen.getByRole("checkbox", { name: "Pix" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Cartão" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Boleto" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar proposta" }));

    expect(
      await screen.findByText("Habilite pelo menos um método de pagamento"),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.find(([url]) => url === "/api/painel/propostas"),
    ).toBeUndefined();
  });

  it("edição v2 preserva prazo, cadência, setup e métodos negociados", async () => {
    const initial = {
      id: "proposal-v2",
      title: "Proposta v2 existente",
      dealId: null,
      clientId: null,
      items: [
        {
          kind: "service",
          refId: "setup-900",
          name: "Setup 900",
          price: 900,
          billingType: "ONE_TIME",
        },
      ],
      discount: null,
      billingCadence: null,
      validUntil: null,
      notes: null,
      billingPlanVersion: 2,
      contractTermMonths: 12,
      recurringCadenceMonths: 3,
      setupInstallmentCount: 4,
      setupInstallmentCadenceMonths: 2,
      commercialTermsSnapshot: {
        version: 2,
        paymentMethods: {
          pix: { enabled: false, discountBps: 0 },
          creditCard: { enabled: true, maxInstallments: 4 },
          boleto: { enabled: false },
        },
      },
    } as ProposalDTO;
    const onSuccess = vi.fn();
    render(
      <PropostaForm
        initial={initial}
        onSuccess={onSuccess}
        onCancel={vi.fn()}
      />,
    );
    await waitForCatalogLoaded();

    expect(screen.getByLabelText("Prazo do contrato")).toHaveValue(12);
    expect(screen.getByLabelText("Cadência recorrente")).toHaveValue("3");
    expect(screen.getByLabelText("Quantidade de cobranças")).toHaveValue(4);
    expect(screen.getByLabelText("Intervalo entre cobranças")).toHaveValue("2");
    expect(screen.getByRole("checkbox", { name: "Pix" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Cartão" })).toBeChecked();
    expect(screen.getByLabelText("Máximo de parcelas do cartão")).toHaveValue(
      "4",
    );

    fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/painel/propostas/proposal-v2",
    );
    expect(JSON.parse(call![1].body)).toMatchObject({
      billingPlanVersion: 2,
      contractTermMonths: 12,
      recurringCadenceMonths: 3,
      setupInstallmentCount: 4,
      setupInstallmentCadenceMonths: 2,
      commercialTermsSnapshot: {
        paymentMethods: {
          pix: { enabled: false, discountBps: 0 },
          creditCard: { enabled: true, maxInstallments: 4 },
          boleto: { enabled: false },
        },
      },
    });
  });
});
