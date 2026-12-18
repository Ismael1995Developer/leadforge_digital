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
import { FlowContratar } from "./FlowContratar";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const offer = {
  productKey: "leadforge_flow",
  versionNumber: 4,
  currency: "BRL",
  packages: [
    {
      code: "free",
      label: "Basic",
      monthlyCents: null,
      yearlyCents: null,
      modules: [],
    },
    {
      code: "plus",
      label: "Plus",
      monthlyCents: 7900,
      yearlyCents: 79000,
      modules: [
        {
          label: "CRM, equipe e arquivos",
          write: true,
          planned: false,
          limits: [],
        },
      ],
    },
    {
      code: "premium",
      label: "Premium",
      monthlyCents: 14900,
      yearlyCents: null,
      modules: [],
    },
  ],
};

const quote = {
  quote: {
    packageCode: "plus",
    billingCycle: "monthly",
    amountCents: 7900,
    termsVersion: "v1",
    issuedAt: "2032-03-10T15:00:00.000Z",
  },
  quoteHash: "a".repeat(64),
};

interface Routes {
  status?: { status: number; body?: unknown };
  checkoutUrl?: string | null;
  estorno?: { status: number; body?: unknown };
}

function stub(routes: Routes = {}) {
  const calls: {
    url: string;
    method: string;
    body?: unknown;
    headers?: unknown;
  }[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    calls.push({
      url: u,
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: init?.headers,
    });
    const json = (status: number, body: unknown) => ({
      ok: status < 400,
      status,
      json: async () => body,
    });
    if (u.endsWith("/api/saas/assinaturas") && !init?.method) {
      const r = routes.status ?? { status: 200, body: { subscriptions: [] } };
      return json(r.status, r.body ?? {});
    }
    if (u.includes("/assinaturas/oferta")) return json(200, { offer });
    if (u.includes("/assinaturas/cotacao")) return json(200, quote);
    if (u.endsWith("/api/saas/assinaturas") && init?.method === "POST") {
      return json(201, { subscription: { id: "sub_12345678" } });
    }
    if (u.endsWith("/pagamento")) {
      return json(200, {
        status: "pending",
        checkoutUrl:
          routes.checkoutUrl === undefined
            ? "https://www.mercadopago.com.br/subscriptions/checkout?id=1"
            : routes.checkoutUrl,
      });
    }
    if (u.endsWith("/estorno")) {
      const r = routes.estorno ?? { status: 200, body: { id: "rr_1" } };
      return json(r.status, r.body ?? {});
    }
    if (u.endsWith("/pagamento/atualizar")) {
      return json(200, {
        subscription: {
          id: "sub_12345678",
          packageCode: "plus",
          billingCycle: "monthly",
          status: "active",
          currentPeriodEnd: "2032-04-10T03:00:00.000Z",
          openCharge: null,
          lastPaidCharge: null,
        },
      });
    }
    return json(404, {});
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls };
}

describe("FlowContratar", () => {
  it("cobrança desligada: mantém o aviso e não mostra planos", async () => {
    stub({ status: { status: 404 } });
    render(<FlowContratar />);
    expect(
      await screen.findByText("Assinatura ainda não disponível."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Contratar Plus")).not.toBeInTheDocument();
  });

  it("membro (403): explica que a assinatura é do titular, sem tentar de novo", async () => {
    stub({ status: { status: 403 } });
    render(<FlowContratar />);
    expect(
      await screen.findByText(/gerenciada pelo titular da organização/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Tentar de novo" }),
    ).not.toBeInTheDocument();
  });

  it("Master (403 ACCOUNT_BLOCKED): diz que é a conta Master e aponta a Gestão SaaS (Feature-036)", async () => {
    stub({
      status: {
        status: 403,
        body: { error: "O Master não contrata.", code: "ACCOUNT_BLOCKED" },
      },
    });
    render(<FlowContratar />);
    expect(
      await screen.findByText(/Você está na conta Master/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Abrir a Gestão SaaS" }),
    ).toHaveAttribute("href", "/dashboard/saas");
    expect(
      screen.queryByText(/gerenciada pelo titular da organização/),
    ).not.toBeInTheDocument();
  });

  it("mostra a oferta do servidor e só segue ao pagamento depois do aceite", async () => {
    const { calls } = stub();
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    render(<FlowContratar />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Contratar Plus" }),
    );
    expect(await screen.findByText(/por mês/)).toBeInTheDocument();
    const go = screen.getByRole("button", { name: "Ir para o pagamento" });
    expect(go).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/aceito os termos/));
    fireEvent.click(go);
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        "https://www.mercadopago.com.br/subscriptions/checkout?id=1",
      ),
    );
    const subscribe = calls.find(
      (c) => c.method === "POST" && c.url.endsWith("/api/saas/assinaturas"),
    )!;
    // o corpo leva só pacote, ciclo, a prova da cotação e o aceite: nunca valor
    expect(subscribe.body).toEqual({
      productKey: "leadforge_flow",
      packageCode: "plus",
      billingCycle: "monthly",
      quote: { hash: "a".repeat(64), issuedAt: "2032-03-10T15:00:00.000Z" },
      consent: { accepted: true, termsVersion: "v1" },
    });
    expect(JSON.stringify(subscribe.body)).not.toMatch(/amount|price|valor/i);
    expect(
      (subscribe.headers as Record<string, string>)["Idempotency-Key"],
    ).toMatch(/^[A-Za-z0-9_-]{16,100}$/);
  });

  it("pagamento pendente: pede ao servidor que releia e mostra o resultado dele", async () => {
    const { calls } = stub({
      status: {
        status: 200,
        body: {
          subscriptions: [
            {
              id: "sub_12345678",
              packageCode: "plus",
              billingCycle: "monthly",
              status: "pending_payment",
              currentPeriodEnd: null,
              openCharge: {
                id: "ch1",
                status: "open",
                amountCents: 7900,
                periodEnd: "x",
              },
              lastPaidCharge: null,
            },
          ],
        },
      },
    });
    render(<FlowContratar />);
    await waitFor(() =>
      expect(screen.getByText("Assinatura ativa")).toBeInTheDocument(),
    );
    expect(
      calls.some(
        (c) => c.url.endsWith("/pagamento/atualizar") && c.method === "POST",
      ),
    ).toBe(true);
  });

  it("sem link de pagamento válido não redireciona e avisa", async () => {
    stub({ checkoutUrl: null });
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    render(<FlowContratar />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Contratar Plus" }),
    );
    fireEvent.click(await screen.findByLabelText(/aceito os termos/));
    fireEvent.click(
      screen.getByRole("button", { name: "Ir para o pagamento" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível abrir o pagamento",
    );
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("Adicionar Legispro (Feature-076.3)", () => {
  function stubAdd(
    trialAlreadyUsed: boolean,
    refusal?: { status: number; body: unknown },
  ) {
    let added = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const u = String(url);
        const json = (status: number, body: unknown) => ({
          ok: status < 400,
          status,
          json: async () => body,
        });
        if (u.endsWith("/api/saas/assinaturas") && !init?.method) {
          return json(200, { subscriptions: [] });
        }
        if (u.includes("/assinaturas/oferta")) {
          return json(200, { offer: added ? offer : null });
        }
        if (u.includes("/assinaturas/cotacao")) return json(200, quote);
        if (u.endsWith("/api/saas/legispro/adicionar")) {
          if (refusal) return json(refusal.status, refusal.body);
          added = true;
          return json(201, { created: true, trialAlreadyUsed });
        }
        return json(404, {});
      }),
    );
  }

  it("teste já usado: avisa (sem tom de erro) que foi adicionado sem teste", async () => {
    stubAdd(true);
    render(<FlowContratar product="erp_juridico" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Adicionar Legispro" }),
    );
    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent(/adicionado sem teste grátis/);
    expect(notice).toHaveTextContent(/Escolha um plano/);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("teste temporariamente indisponível: aviso neutro (status), sem alerta, e o botão continua", async () => {
    stubAdd(false, {
      status: 409,
      body: {
        error:
          "O teste grátis do LegisPro está temporariamente indisponível. Nada foi alterado. Tente de novo mais tarde.",
        code: "TRIAL_UNAVAILABLE",
      },
    });
    render(<FlowContratar product="erp_juridico" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Adicionar Legispro" }),
    );
    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent(/temporariamente indisponível/);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Adicionar Legispro" }),
    ).toBeEnabled();
  });

  it("outra recusa continua como erro", async () => {
    stubAdd(false, { status: 409, body: { error: "Sem versão liberada." } });
    render(<FlowContratar product="erp_juridico" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Adicionar Legispro" }),
    );
    expect((await screen.findAllByRole("alert"))[0]).toHaveTextContent(
      "Sem versão liberada.",
    );
  });

  it("com teste: nenhum aviso", async () => {
    stubAdd(false);
    render(<FlowContratar product="erp_juridico" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Adicionar Legispro" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Adicionar Legispro" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(/sem teste grátis/)).not.toBeInTheDocument();
  });
});

describe("pedido de estorno (Bug-031)", () => {
  const ativa = {
    status: 200,
    body: {
      twoFactorEnabled: false,
      subscriptions: [
        {
          id: "sub_12345678",
          productKey: "leadforge_flow",
          packageCode: "plus",
          billingCycle: "monthly",
          status: "active",
          currentPeriodEnd: "2032-04-10T03:00:00.000Z",
          openCharge: null,
          lastPaidCharge: {
            id: "ch_12345678",
            status: "paid",
            amountCents: 5990,
            periodEnd: "2032-04-10T03:00:00.000Z",
            paidAt: "2032-03-10T15:00:00.000Z",
          },
        },
      ],
    },
  };

  async function pedir() {
    render(<FlowContratar />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Pedir estorno" }),
    );
    fireEvent.change(screen.getByLabelText(/Conte o motivo/), {
      target: { value: "nao gostei kk" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enviar pedido" }));
  }

  it("sem 2FA: explica e leva a ativar, em vez de 'Não foi possível enviar o pedido agora'", async () => {
    stub({
      status: ativa,
      estorno: {
        status: 403,
        body: { error: "Ative a verificação.", code: "TWO_FACTOR_REQUIRED" },
      },
    });
    await pedir();
    expect(
      await screen.findByText(
        "Ative a verificação em duas etapas para pedir estorno.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Ativar verificação em duas etapas" }),
    ).toHaveAttribute("href", expect.stringContaining("/conta/seguranca"));
    expect(
      screen.queryByText("Não foi possível enviar o pedido agora."),
    ).not.toBeInTheDocument();
  });

  it("outra recusa mostra a mensagem do servidor", async () => {
    stub({
      status: ativa,
      estorno: {
        status: 404,
        body: {
          error: "Não há pagamento aprovado para estornar.",
          code: "CHARGE_NOT_FOUND",
        },
      },
    });
    await pedir();
    expect(
      await screen.findByText("Não há pagamento aprovado para estornar."),
    ).toBeInTheDocument();
  });

  it("com sucesso, confirma o envio", async () => {
    stub({ status: ativa });
    await pedir();
    expect(
      await screen.findByText(/Pedido de estorno enviado/),
    ).toBeInTheDocument();
  });
});
