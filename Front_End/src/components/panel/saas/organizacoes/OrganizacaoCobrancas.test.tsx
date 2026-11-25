// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { OrganizacaoCobrancas } from "./OrganizacaoCobrancas";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const billing = {
  subscriptions: [
    {
      id: "sub_1",
      productKey: "erp_juridico",
      packageCode: "plus",
      billingCycle: "monthly",
      status: "active",
      paymentMethod: "pix",
      currentPeriodStart: "2032-03-10T15:00:00.000Z",
      currentPeriodEnd: "2032-04-10T15:00:00.000Z",
      charges: [
        {
          id: "ch_paid_0001",
          status: "paid",
          amountCents: 500,
          currency: "BRL",
          periodStart: "2032-03-10T15:00:00.000Z",
          periodEnd: "2032-04-10T15:00:00.000Z",
          dueAt: "2032-03-11T15:00:00.000Z",
          paidAt: "2032-03-10T16:00:00.000Z",
          paymentMethod: "pix",
          attemptStatus: "approved",
          refundStatus: null,
        },
        {
          id: "ch_open_0002",
          status: "open",
          amountCents: 18900,
          currency: "BRL",
          periodStart: "2032-04-10T15:00:00.000Z",
          periodEnd: "2032-05-10T15:00:00.000Z",
          dueAt: "2032-04-10T15:00:00.000Z",
          paidAt: null,
          paymentMethod: "pix",
          attemptStatus: null,
          refundStatus: null,
        },
      ],
      events: [
        {
          id: "e1",
          at: "2032-03-10T16:00:00.000Z",
          type: "email_sent",
          label: "E-mail de cobrança enviado",
        },
      ],
    },
  ],
};

function stub(
  refundResponse: { status: number; body: unknown } = {
    status: 200,
    body: { ok: true, outcome: "confirmed" },
  },
  resendResponse: { status: number; body: unknown } = {
    status: 200,
    body: { ok: true, outcome: "sent", attachment: true },
  },
) {
  const calls: {
    url: string;
    method: string;
    body?: Record<string, unknown>;
  }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push({
        url: u,
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      if (u.includes("/rotulos-planos"))
        return { ok: false, status: 500, json: async () => ({}) };
      if (u.endsWith("/reenviar-confirmacao")) {
        return {
          ok: resendResponse.status < 400,
          status: resendResponse.status,
          json: async () => resendResponse.body,
        };
      }
      if (u.endsWith("/estornar")) {
        return {
          ok: refundResponse.status < 400,
          status: refundResponse.status,
          json: async () => refundResponse.body,
        };
      }
      return { ok: true, status: 200, json: async () => billing };
    }),
  );
  return calls;
}

describe("OrganizacaoCobrancas (033.A7/A9)", () => {
  it("lista assinatura, cobranças com status, valor, vencimento e forma de pagamento", async () => {
    stub();
    render(<OrganizacaoCobrancas organizationId="org_1" />);
    expect(await screen.findByText("LegisPro")).toBeInTheDocument();
    expect(screen.getByText("Ativa")).toBeInTheDocument();
    expect(screen.getByText(/Forma de pagamento: Pix/)).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(within(table).getByText("Paga")).toBeInTheDocument();
    expect(within(table).getByText("Em aberto")).toBeInTheDocument();
    expect(within(table).getByText(/R\$\s*5,00/)).toBeInTheDocument();
    expect(within(table).getByText(/R\$\s*189,00/)).toBeInTheDocument();
    expect(screen.getByText("Eventos (1)")).toBeInTheDocument();
  });

  it("só a cobrança paga tem o botão Estornar", async () => {
    stub();
    render(<OrganizacaoCobrancas organizationId="org_1" />);
    await screen.findByText("LegisPro");
    expect(
      screen.getAllByRole("button", { name: /Estornar a cobrança/ }),
    ).toHaveLength(1);
  });

  it("Estornar pede o motivo, manda a chave e confirma", async () => {
    const calls = stub();
    render(<OrganizacaoCobrancas organizationId="org_1" />);
    await screen.findByText("LegisPro");
    fireEvent.click(
      screen.getByRole("button", { name: /Estornar a cobrança/ }),
    );
    const confirm = screen.getByRole("button", { name: /Estornar R\$\s*5,00/ });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "Compra de teste interno, estorno combinado" },
    });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(
      await screen.findByText("Estorno confirmado no Mercado Pago."),
    ).toBeInTheDocument();
    const post = calls.find((c) => c.url.endsWith("/estornar"))!;
    expect(post.url).toBe(
      "/api/painel/saas/organizacoes/org_1/cobrancas/ch_paid_0001/estornar",
    );
    expect(post.method).toBe("POST");
    expect(post.body).toMatchObject({
      reason: "Compra de teste interno, estorno combinado",
    });
    expect(String(post.body!.idempotencyKey)).toMatch(/^estorno-ch_paid_0001-/);
  });

  it("erro do servidor aparece no modal e não fecha", async () => {
    stub({
      status: 409,
      body: { error: "só cobrança paga pode ser estornada" },
    });
    render(<OrganizacaoCobrancas organizationId="org_1" />);
    await screen.findByText("LegisPro");
    fireEvent.click(
      screen.getByRole("button", { name: /Estornar a cobrança/ }),
    );
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "Compra de teste interno, estorno combinado" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Estornar R\$\s*5,00/ }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "só cobrança paga",
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Estornar R\$\s*5,00/ }),
      ).toBeEnabled(),
    );
  });

  it("destaca a próxima cobrança em aberto", async () => {
    stub();
    render(<OrganizacaoCobrancas organizationId="org_1" />);
    await screen.findByText("LegisPro");
    expect(screen.getByText(/Próxima cobrança:/)).toHaveTextContent(
      /R\$\s*189,00/,
    );
  });

  it("cobrança paga tem o link do recibo em PDF; a em aberto não tem", async () => {
    stub();
    render(<OrganizacaoCobrancas organizationId="org_1" />);
    await screen.findByText("LegisPro");
    const links = screen.getAllByRole("link", { name: /Recibo em PDF/ });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute(
      "href",
      "/api/painel/saas/organizacoes/org_1/cobrancas/ch_paid_0001/recibo",
    );
    expect(links[0]).toHaveAttribute(
      "rel",
      expect.stringContaining("noopener"),
    );
    expect(
      screen.getAllByRole("button", { name: /Reenviar a confirmação/ }),
    ).toHaveLength(1);
  });

  it("Reenviar confirmação exige motivo, manda só o motivo e avisa o resultado", async () => {
    const calls = stub();
    render(<OrganizacaoCobrancas organizationId="org_1" />);
    await screen.findByText("LegisPro");
    fireEvent.click(
      screen.getByRole("button", { name: /Reenviar a confirmação/ }),
    );
    const confirm = screen.getByRole("button", { name: "Reenviar e-mail" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "Cliente pediu a segunda via do recibo" },
    });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(
      await screen.findByText(/Confirmação reenviada ao titular com o recibo/),
    ).toBeInTheDocument();
    const post = calls.find((c) => c.url.endsWith("/reenviar-confirmacao"))!;
    expect(post.url).toBe(
      "/api/painel/saas/organizacoes/org_1/cobrancas/ch_paid_0001/reenviar-confirmacao",
    );
    expect(post.method).toBe("POST");
    expect(post.body).toEqual({
      reason: "Cliente pediu a segunda via do recibo",
    });
  });

  it("reenvio que falha no e-mail aparece no modal e não fecha", async () => {
    stub(undefined, {
      status: 200,
      body: { ok: false, outcome: "failed" },
    });
    render(<OrganizacaoCobrancas organizationId="org_1" />);
    await screen.findByText("LegisPro");
    fireEvent.click(
      screen.getByRole("button", { name: /Reenviar a confirmação/ }),
    );
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "Cliente pediu a segunda via do recibo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reenviar e-mail" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /O envio falhou/,
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Reenviar e-mail" }),
      ).toBeEnabled(),
    );
  });

  it("falha ao carregar mostra erro e permite tentar de novo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })),
    );
    render(<OrganizacaoCobrancas organizationId="org_1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível carregar",
    );
    expect(
      screen.getByRole("button", { name: "Tentar de novo" }),
    ).toBeInTheDocument();
  });
});
