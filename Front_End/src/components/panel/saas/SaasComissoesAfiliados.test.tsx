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
import { describeReward } from "@backend/lib/saas-referral/status";
import { SaasComissoesAfiliados } from "./SaasComissoesAfiliados";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const base = {
  code: "ABCDEFGH",
  affiliate: "Ana Afiliada",
  availableAt: "2026-11-17T12:00:00.000Z",
  paidAt: null,
  paymentNote: null,
  reversedAt: null,
  needsRecovery: false,
  installmentFrom: 1,
  monthsCovered: 1,
};
const items = [
  { ...base, id: "c-aaaaa", amountCents: 990, status: "AVAILABLE" },
  {
    ...base,
    id: "c-bbbbb",
    amountCents: 500,
    status: "REVERSED",
    paidAt: "2026-11-18T12:00:00.000Z",
    needsRecovery: true,
  },
];

describe("SaasComissoesAfiliados", () => {
  it("lista as comissões, soma o que falta pagar e alerta a estornada depois de paga", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ items }),
      })),
    );
    render(<SaasComissoesAfiliados />);
    expect(await screen.findAllByText(/Ana Afiliada/)).toHaveLength(2);
    expect(screen.getByText(/Total a pagar: R\$\s*9,90/)).toBeInTheDocument();
    expect(screen.getByText("Recuperar valor pago")).toBeInTheDocument();
    // Só a disponível tem o botão.
    expect(
      screen.getAllByRole("button", { name: "Marcar como paga" }),
    ).toHaveLength(1);
  });

  it("registra o pagamento com a nota digitada e recarrega", async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          calls.push({ url, body: JSON.parse(String(init.body)) });
          return { ok: true, status: 200, json: async () => ({ ok: true }) };
        }
        return { ok: true, status: 200, json: async () => ({ items }) };
      }),
    );
    vi.spyOn(window, "prompt").mockReturnValue("PIX 17/11");
    render(<SaasComissoesAfiliados />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Marcar como paga" }),
    );
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].url).toBe(
      "/api/painel/saas/indicacoes/comissoes/c-aaaaa/pagar",
    );
    expect(calls[0].body).toEqual({ note: "PIX 17/11" });
  });

  it("cancelar a janela de nota não registra nada", async () => {
    const posts = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") posts(url);
        return { ok: true, status: 200, json: async () => ({ items }) };
      }),
    );
    vi.spyOn(window, "prompt").mockReturnValue(null);
    render(<SaasComissoesAfiliados />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Marcar como paga" }),
    );
    expect(posts).not.toHaveBeenCalled();
  });
});

describe("describeReward", () => {
  it("descreve cada tipo de benefício e a carência", () => {
    expect(
      describeReward({
        rewardType: "SEATS",
        rewardAmount: 2,
        rewardMonths: 12,
        validationDays: 0,
      }),
    ).toBe(
      "Quando uma organização que você indicou fizer o primeiro pagamento, você ganha 2 assentos extras por 12 meses.",
    );
    expect(
      describeReward({
        rewardType: "CREDIT_FIXED",
        rewardAmount: 5000,
        rewardMonths: null,
        validationDays: 7,
      }),
    ).toMatch(/após 7 dias sem estorno, você ganha R\$\s*50,00 de crédito/);
    expect(
      describeReward({
        rewardType: "CREDIT_PERCENT",
        rewardAmount: 1000,
        rewardMonths: null,
        validationDays: 0,
      }),
    ).toContain("crédito de 10% do valor pago pela indicada");
  });
});
