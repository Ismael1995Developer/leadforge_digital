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
import { SaasProgramasIndicacao } from "./SaasProgramasIndicacao";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const flow = {
  productKey: "leadforge_flow",
  active: true,
  rewardType: "SEATS",
  rewardAmount: 2,
  rewardMonths: 12,
  validationDays: 0,
  maxRewardsPerReferrer: null,
  affiliateCommissionBps: null,
  isDefault: true,
};
const legis = {
  ...flow,
  productKey: "erp_juridico",
  rewardType: "CREDIT_FIXED",
  rewardAmount: 5000,
  rewardMonths: null,
  validationDays: 7,
  isDefault: false,
};

function stub() {
  const puts: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push({ url, body: JSON.parse(String(init.body)) });
        return { ok: true, status: 200, json: async () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ items: [flow, legis] }),
      };
    }),
  );
  return puts;
}

describe("SaasProgramasIndicacao", () => {
  it("mostra um cartão por produto, com o padrão marcado", async () => {
    stub();
    render(<SaasProgramasIndicacao />);
    expect(await screen.findByText("LeadForge Flow")).toBeInTheDocument();
    expect(screen.getByText("LegisPro")).toBeInTheDocument();
    expect(screen.getByText("Padrão")).toBeInTheDocument();
  });

  it("converte reais em centavos e envia só ao salvar", async () => {
    const puts = stub();
    render(<SaasProgramasIndicacao />);
    await screen.findByText("LegisPro");
    const form = screen.getByRole("form", { name: "Regras de LegisPro" });
    const valor = form.querySelector(
      "#prog-erp_juridico-valor",
    ) as HTMLInputElement;
    expect(valor.value).toBe("50");
    fireEvent.change(valor, { target: { value: "75.5" } });
    expect(puts).toHaveLength(0);
    fireEvent.click(form.querySelector("button[type=submit]")!);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].url).toBe(
      "/api/painel/saas/indicacoes/programas/erp_juridico",
    );
    expect(puts[0].body).toMatchObject({
      rewardType: "CREDIT_FIXED",
      rewardAmount: 7550,
      validationDays: 7,
      rewardMonths: null,
    });
    expect(await screen.findByText("Regras salvas.")).toBeInTheDocument();
  });

  it("assentos pedem a duração em meses", async () => {
    stub();
    render(<SaasProgramasIndicacao />);
    const form = await screen.findByRole("form", {
      name: "Regras de LeadForge Flow",
    });
    const meses = form.querySelector(
      "#prog-leadforge_flow-meses",
    ) as HTMLInputElement;
    expect(meses).toBeRequired();
    expect(meses.value).toBe("12");
  });
});
