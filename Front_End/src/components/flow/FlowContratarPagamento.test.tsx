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

/**
 * Feature-033.A5: forma de pagamento (cartão, débito, Pix), aviso do 2FA antes
 * do botão e tela do Pix. O servidor é simulado por `fetch`.
 */

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const offer = {
  productKey: "erp_juridico",
  versionNumber: 1,
  currency: "BRL",
  packages: [
    {
      code: "plus",
      label: "Plus",
      monthlyCents: 18900,
      yearlyCents: 210000,
      modules: [],
    },
  ],
  addons: [],
  services: [],
};

const quote = {
  quote: {
    packageCode: "plus",
    billingCycle: "monthly",
    amountCents: 18900,
    termsVersion: "v1",
    issuedAt: "2032-03-10T15:00:00.000Z",
  },
  quoteHash: "a".repeat(64),
};

const pix = {
  qrCode: "00020126PIXCOPIAECOLA",
  qrCodeBase64: "QkFTRTY0",
  expiresAt: new Date(Date.now() + 2 * 3_600_000).toISOString(),
};

interface Setup {
  status?: Record<string, unknown>;
  payResponse?: Record<string, unknown>;
}

function stub({ status = {}, payResponse }: Setup = {}) {
  const calls: {
    url: string;
    method: string;
    body?: Record<string, unknown>;
  }[] = [];
  // A assinatura criada pelo teste passa a aparecer no status, como no servidor.
  let created: Record<string, unknown> | null = null;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    calls.push({
      url: u,
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const json = (code: number, body: unknown) => ({
      ok: code < 400,
      status: code,
      json: async () => body,
    });
    const subs = () =>
      (status.subscriptions as unknown[] | undefined) ??
      (created ? [created] : []);
    if (u.endsWith("/api/saas/assinaturas") && !init?.method) {
      return json(200, {
        twoFactorEnabled: true,
        paymentMethods: ["credit_card", "pix"],
        ...status,
        subscriptions: subs(),
      });
    }
    if (u.includes("/assinaturas/oferta")) return json(200, { offer });
    if (u.includes("/assinaturas/cotacao")) return json(200, quote);
    if (u.endsWith("/api/saas/assinaturas") && init?.method === "POST") {
      created = {
        id: "sub_12345678",
        productKey: "erp_juridico",
        packageCode: "plus",
        billingCycle: "monthly",
        paymentMethod: "credit_card",
        status: "pending_payment",
        currentPeriodEnd: null,
        openCharge: {
          id: "ch1",
          status: "open",
          amountCents: 18900,
          periodEnd: "x",
          payment: null,
        },
        lastPaidCharge: null,
      };
      return json(201, { subscription: { id: "sub_12345678" } });
    }
    if (u.endsWith("/pagamento")) {
      const body = payResponse ?? {
        status: "pending",
        method: "pix",
        checkoutUrl: null,
        pix,
      };
      if (created && (body.pix || body.checkoutUrl)) {
        (created.openCharge as Record<string, unknown>).payment = {
          method: body.method,
          checkoutUrl: body.checkoutUrl,
          pix: body.pix,
          expiresAt: null,
        };
      }
      return json(200, body);
    }
    if (u.endsWith("/pagamento/atualizar")) {
      return json(200, { subscription: subs()[0] ?? null });
    }
    return json(404, {});
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls };
}

async function openQuote() {
  render(<FlowContratar product="erp_juridico" />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Contratar Plus" }),
  );
  await screen.findByText(/Você vai assinar o plano/);
}

describe("FlowContratar — forma de pagamento (033.A5)", () => {
  it("mostra só as formas que o servidor aceita (débito atrás de flag)", async () => {
    stub();
    await openQuote();
    expect(
      screen.getByLabelText("Cartão de crédito (recorrente)"),
    ).toBeChecked();
    expect(screen.getByLabelText("Pix")).toBeInTheDocument();
    expect(screen.queryByLabelText("Cartão de débito")).not.toBeInTheDocument();
    expect(screen.queryByText(/boleto/i)).not.toBeInTheDocument();
  });

  it("com o débito ligado ele aparece e vai ao Checkout Pro", async () => {
    const { calls } = stub({
      status: { paymentMethods: ["credit_card", "debit_card", "pix"] },
      payResponse: {
        status: "pending",
        method: "debit_card",
        checkoutUrl:
          "https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=1",
        pix: null,
      },
    });
    const assign = vi.fn();
    vi.stubGlobal("location", { assign, pathname: "/conta/plano", search: "" });
    await openQuote();
    fireEvent.click(screen.getByLabelText("Cartão de débito"));
    fireEvent.click(screen.getByLabelText(/aceito os termos/));
    fireEvent.click(
      screen.getByRole("button", { name: "Ir para o pagamento" }),
    );
    await waitFor(() => expect(assign).toHaveBeenCalled());
    const pay = calls.find((c) => c.url.endsWith("/pagamento"))!;
    expect(pay.body).toEqual({
      subscriptionId: "sub_12345678",
      paymentMethod: "debit_card",
    });
  });

  it("Pix: gera o código e mostra QR, copia-e-cola e validade, sem redirecionar", async () => {
    const { calls } = stub();
    const assign = vi.fn();
    vi.stubGlobal("location", { assign, pathname: "/conta/plano", search: "" });
    await openQuote();
    fireEvent.click(screen.getByLabelText("Pix"));
    fireEvent.click(screen.getByLabelText(/aceito os termos/));
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));
    expect(await screen.findByLabelText("Pix copia e cola")).toHaveValue(
      "00020126PIXCOPIAECOLA",
    );
    expect(screen.getByAltText("QR Code do Pix")).toBeInTheDocument();
    expect(screen.getByText(/Vale por mais/)).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
    expect(calls.find((c) => c.url.endsWith("/pagamento"))!.body).toEqual({
      subscriptionId: "sub_12345678",
      paymentMethod: "pix",
    });
  });

  it("sem 2FA: avisa ANTES do botão, com o link que volta ao checkout, e trava o pagamento", async () => {
    stub({ status: { twoFactorEnabled: false } });
    vi.stubGlobal("location", {
      assign: vi.fn(),
      pathname: "/conta/plano",
      search: "?produto=erp_juridico&plano=plus&ciclo=monthly",
    });
    await openQuote();
    expect(
      screen.getByText("Ative a verificação em duas etapas para contratar."),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", {
      name: "Ativar verificação em duas etapas",
    });
    expect(link).toHaveAttribute(
      "href",
      `/conta/seguranca?next=${encodeURIComponent("/conta/plano?produto=erp_juridico&plano=plus&ciclo=monthly")}`,
    );
    fireEvent.click(screen.getByLabelText(/aceito os termos/));
    expect(
      screen.getByRole("button", { name: "Ir para o pagamento" }),
    ).toBeDisabled();
  });
});

describe("FlowContratar — cobrança em aberto (033.A5)", () => {
  const withOpenCharge = (payment: Record<string, unknown> | null) => ({
    subscriptions: [
      {
        id: "sub_12345678",
        productKey: "erp_juridico",
        packageCode: "plus",
        billingCycle: "monthly",
        paymentMethod: "pix",
        status: "pending_payment",
        currentPeriodEnd: null,
        openCharge: {
          id: "ch1",
          status: "open",
          amountCents: 18900,
          periodEnd: "x",
          payment,
        },
        lastPaidCharge: null,
      },
    ],
  });

  it("retoma o Pix guardado e permite trocar a forma agora", async () => {
    const { calls } = stub({
      status: withOpenCharge({
        method: "pix",
        checkoutUrl: null,
        pix,
        expiresAt: pix.expiresAt,
      }),
      payResponse: {
        status: "pending",
        method: "credit_card",
        checkoutUrl:
          "https://www.mercadopago.com.br/subscriptions/checkout?id=1",
        pix: null,
      },
    });
    const assign = vi.fn();
    vi.stubGlobal("location", { assign, pathname: "/conta/plano", search: "" });
    render(<FlowContratar product="erp_juridico" />);
    expect(await screen.findByLabelText("Pix copia e cola")).toHaveValue(
      "00020126PIXCOPIAECOLA",
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Pagar com Cartão de crédito/ }),
    );
    await waitFor(() => expect(assign).toHaveBeenCalled());
    const pay = calls.filter((c) => c.url.endsWith("/pagamento")).at(-1)!;
    expect(pay.body).toEqual({
      subscriptionId: "sub_12345678",
      paymentMethod: "credit_card",
    });
  });

  it("Pix vencido: avisa e oferece gerar um novo", async () => {
    const { calls } = stub({
      status: withOpenCharge({
        method: "pix",
        checkoutUrl: null,
        pix: { ...pix, expiresAt: new Date(Date.now() - 60_000).toISOString() },
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      }),
    });
    vi.stubGlobal("location", {
      assign: vi.fn(),
      pathname: "/conta/plano",
      search: "",
    });
    render(<FlowContratar product="erp_juridico" />);
    expect(await screen.findByText(/Este Pix expirou/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Pix copia e cola")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Gerar novo Pix" }));
    await waitFor(() =>
      expect(
        calls.filter((c) => c.url.endsWith("/pagamento")).length,
      ).toBeGreaterThan(0),
    );
    expect(
      calls.filter((c) => c.url.endsWith("/pagamento")).at(-1)!.body,
    ).toEqual({ subscriptionId: "sub_12345678", paymentMethod: "pix" });
  });

  it("link do débito em aberto é mostrado para retomar o pagamento", async () => {
    stub({
      status: withOpenCharge({
        method: "debit_card",
        checkoutUrl:
          "https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=9",
        pix: null,
        expiresAt: null,
      }),
    });
    render(<FlowContratar product="erp_juridico" />);
    expect(
      await screen.findByRole("link", {
        name: /Abrir o pagamento no Mercado Pago/,
      }),
    ).toHaveAttribute("href", expect.stringContaining("pref_id=9"));
  });
});
