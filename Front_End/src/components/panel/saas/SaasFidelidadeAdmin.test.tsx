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
import { SaasFidelidadeAdmin, rewardText } from "./SaasFidelidadeAdmin";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const program = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  productKey: "erp_juridico",
  name: "Fiel de 6 meses",
  packages: [],
  milestoneType: "PAID_RENEWALS",
  milestoneValue: 6,
  rewardType: "CREDIT_FIXED",
  rewardAmount: 1000,
  rewardMonths: null,
  graceDays: 7,
  expiresAfterDays: 90,
  maxPerOrganization: 1,
  status: "ACTIVE",
  ...over,
});

function mockApi(programs: unknown[] = [program()]) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body as string | undefined });
      if (method !== "GET") {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return {
        ok: true,
        json: async () => ({
          programs,
          results: [
            {
              programId: "p1",
              enrolled: 3,
              name: "Fiel de 6 meses",
              productKey: "erp_juridico",
              status: "ACTIVE",
              eligible: 2,
              approved: 3,
              reversed: 1,
              expired: 1,
              canceled: 0,
              issuedCents: 5000,
              returnedCents: 2000,
            },
          ],
        }),
      };
    }),
  );
  return calls;
}

describe("SaasFidelidadeAdmin", () => {
  it("o texto da recompensa vem do programa", () => {
    expect(
      rewardText({ rewardType: "CREDIT_FIXED", rewardAmount: 1000 }),
    ).toMatch(/R\$\s?10,00/);
    expect(
      rewardText({ rewardType: "CREDIT_PERCENT", rewardAmount: 1500 }),
    ).toMatch(/15% da cobrança/);
    expect(rewardText({ rewardType: "SEATS", rewardAmount: 2 })).toBe(
      "2 assento(s)",
    );
  });

  it("mostra o programa com os resultados (emitido, devolvido)", async () => {
    mockApi();
    render(<SaasFidelidadeAdmin />);
    expect(await screen.findByText("Fiel de 6 meses")).toBeInTheDocument();
    expect(screen.getByText(/2 aguardando · 3 aprovado/)).toBeInTheDocument();
    expect(screen.getByText(/devolvido R\$\s?20,00/)).toBeInTheDocument();
    expect(screen.getByText("Pausar")).toBeInTheDocument();
    expect(screen.queryByText("Ativar")).toBeNull();
  });

  it("sem programa explica que ninguém recebe nada", async () => {
    mockApi([]);
    render(<SaasFidelidadeAdmin />);
    expect(
      await screen.findByText(/ninguém recebe nada até você criar um/),
    ).toBeInTheDocument();
  });

  it("criar converte reais em centavos e envia a validade", async () => {
    const calls = mockApi([]);
    render(<SaasFidelidadeAdmin />);
    await screen.findByText(/ninguém recebe nada/);
    fireEvent.change(screen.getByLabelText("Nome do programa"), {
      target: { value: "Fiel Plus" },
    });
    fireEvent.change(screen.getByLabelText("Valor (R$)"), {
      target: { value: "12,50" },
    });
    fireEvent.change(screen.getByLabelText(/Validade do crédito/), {
      target: { value: "60" },
    });
    fireEvent.click(screen.getByText("Criar programa"));
    await waitFor(() => {
      const post = calls.find((c) => c.method === "POST");
      expect(post).toBeTruthy();
      expect(JSON.parse(post!.body!)).toMatchObject({
        productKey: "erp_juridico",
        name: "Fiel Plus",
        rewardType: "CREDIT_FIXED",
        rewardAmount: 1250,
        expiresAfterDays: 60,
        milestoneType: "PAID_RENEWALS",
      });
    });
  });

  it("pausar e encerrar usam a rota de status", async () => {
    const calls = mockApi();
    render(<SaasFidelidadeAdmin />);
    fireEvent.click(await screen.findByText("Pausar"));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "PATCH" &&
            c.url.endsWith("/p1/status") &&
            c.body === JSON.stringify({ status: "PAUSED" }),
        ),
      ).toBe(true),
    );
  });
});
