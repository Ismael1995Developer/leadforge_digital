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
import { SaasRecuperacaoAdmin } from "./SaasRecuperacaoAdmin";
import { SaasExperienciaResumo, npsText } from "./SaasExperienciaResumo";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const rule = {
  id: "r1",
  productKey: "erp_juridico",
  reason: "PAYMENT_PENDING",
  active: true,
  delayDays: 1,
  maxAttempts: 2,
  intervalDays: 7,
  title: "Regularize seu pagamento",
  body: "Texto",
  couponCode: null,
};

const payload = (rules: unknown[]) => ({
  rules,
  coupons: [
    { code: "VOLTA10", reason: "PAYMENT_PENDING", products: [] },
    { code: "CANCELA20", reason: "CANCELED", products: [] },
  ],
  reasons: {
    PAYMENT_PENDING: "Pagamento pendente",
    TRIAL_ENDING: "Teste acabando",
  },
  report: {
    byReason: [{ reason: "PAYMENT_PENDING", sent: 4, recovered: 1 }],
    totalSent: 4,
    recoveredOrganizations: 1,
    recoveredRevenueCents: 9900,
    revenueWindowDays: 30,
  },
});

function mockApi(rules: unknown[]) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: init?.body as string | undefined,
      });
      // A API nunca responde no mesmo tick: o formulário aparece antes dos
      // dados. Sem este atraso o teste esconderia a corrida que quebrou o CI.
      await new Promise((r) => setTimeout(r, 20));
      return { ok: true, json: async () => payload(rules) };
    }),
  );
  return calls;
}

describe("SaasRecuperacaoAdmin", () => {
  it("mostra indicadores e a regra com seus números", async () => {
    mockApi([rule]);
    render(<SaasRecuperacaoAdmin />);
    expect(await screen.findByText("Regularize seu pagamento")).toBeVisible();
    expect(screen.getByText(/R\$\s*99,00/)).toBeVisible();
    expect(screen.getByText(/4 enviada\(s\), 1 recuperada\(s\)/)).toBeVisible();
  });

  it("sem regra: avisa que nada é enviado", async () => {
    mockApi([]);
    render(<SaasRecuperacaoAdmin />);
    expect(
      await screen.findByText(/nenhuma mensagem é enviada/i),
    ).toBeVisible();
  });

  it("pausar envia PATCH com active=false", async () => {
    const calls = mockApi([rule]);
    render(<SaasRecuperacaoAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "Pausar" }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "PATCH")).toBe(true),
    );
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.url).toMatch(/\/regras\/r1$/);
    expect(JSON.parse(patch.body!)).toEqual({ active: false });
  });

  it("excluir pede confirmação e envia DELETE", async () => {
    const calls = mockApi([rule]);
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<SaasRecuperacaoAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "Excluir" }));
    expect(calls.some((x) => x.method === "DELETE")).toBe(false);
    confirmar.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Excluir" }));
    await waitFor(() =>
      expect(calls.some((x) => x.method === "DELETE")).toBe(true),
    );
    expect(calls.find((x) => x.method === "DELETE")!.url).toMatch(
      /\/regras\/r1$/,
    );
  });

  it("o cupom oferecido é só o de remarketing do motivo escolhido; canal com e-mail", async () => {
    const calls = mockApi([]);
    render(<SaasRecuperacaoAdmin />);
    // O select existe antes de a API responder; espera os cupons chegarem.
    await screen.findByRole("option", { name: "VOLTA10" });
    const cupom = screen.getByLabelText(
      /Cupom de remarketing/,
    ) as HTMLSelectElement;
    const codigos = Array.from(cupom.options).map((o) => o.value);
    expect(codigos).toContain("VOLTA10");
    expect(codigos).not.toContain("CANCELA20");

    fireEvent.change(screen.getByLabelText("Motivo"), {
      target: { value: "TRIAL_ENDING" },
    });
    expect(
      screen.getByText(/Nenhum cupom marcado como remarketing/),
    ).toBeVisible();

    fireEvent.change(screen.getByLabelText("Canal"), {
      target: { value: "INTERNAL_EMAIL" },
    });
    fireEvent.change(screen.getByLabelText(/Título/), {
      target: { value: "Oi" },
    });
    fireEvent.change(screen.getByLabelText(/Texto/), {
      target: { value: "Corpo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Criar regra" }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST")).toBe(true),
    );
    expect(
      JSON.parse(calls.find((c) => c.method === "POST")!.body!),
    ).toMatchObject({ channel: "INTERNAL_EMAIL", reason: "TRIAL_ENDING" });
  });

  it("criar regra exige título e texto", async () => {
    mockApi([]);
    render(<SaasRecuperacaoAdmin />);
    const botao = await screen.findByRole("button", { name: "Criar regra" });
    expect(botao).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Título/), {
      target: { value: "Oi" },
    });
    fireEvent.change(screen.getByLabelText(/Texto/), {
      target: { value: "Corpo" },
    });
    expect(botao).toBeEnabled();
  });
});

describe("SaasExperienciaResumo", () => {
  it("NPS sem resposta aparece como 'Sem dados', nunca zero", () => {
    expect(npsText(null)).toBe("Sem dados");
    expect(npsText(0)).toBe("0");
  });

  it("um bloco fora do ar não esconde os outros", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          nps: null,
          onboarding: { organizations: 4, completed: 2, abandoned: 1 },
          waitlist: null,
          loyalty: null,
          recovery: {
            sent: 3,
            recoveredOrganizations: 1,
            recoveredRevenueCents: 5000,
          },
        }),
      })),
    );
    render(<SaasExperienciaResumo />);
    expect(await screen.findByText(/2 de 4 concluíram/)).toBeVisible();
    expect(screen.getAllByText("Indisponível agora.").length).toBe(3);
    expect(screen.getByText(/R\$\s*50,00/)).toBeVisible();
  });
});
