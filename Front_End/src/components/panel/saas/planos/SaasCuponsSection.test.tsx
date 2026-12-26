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
import type { AdminCouponDTO } from "@backend/lib/saas-coupons/repository";
import { SaasCuponsSection } from "./SaasCuponsSection";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row: AdminCouponDTO = {
  id: "cm" + "a".repeat(23),
  code: "BLACK20",
  description: "Black Friday",
  discountType: "PERCENT",
  discountValue: 20,
  packages: ["plus"],
  products: [],
  durationCycles: 3,
  validFrom: null,
  validUntil: null,
  usageLimit: 50,
  usageCount: 4,
  status: "ACTIVE",
  remarketingReason: null,
  agreement: false,
  createdAt: "2026-11-01T00:00:00.000Z",
};

function stub(
  items: AdminCouponDTO[] | number,
  write = 200,
  simulate?: object,
) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/simular")) {
      return { ok: true, status: 200, json: async () => simulate ?? {} };
    }
    if (init?.method) {
      return { ok: write < 400, status: write, json: async () => ({}) };
    }
    if (typeof items === "number") {
      return { ok: false, status: items, json: async () => ({}) };
    }
    return { ok: true, status: 200, json: async () => ({ items }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const writes = (m: ReturnType<typeof stub>) =>
  m.mock.calls.filter(([, i]) => i?.method);

describe("SaasCuponsSection", () => {
  it("lista com desconto, duração, audiência (Plus) e usos", async () => {
    stub([row]);
    render(<SaasCuponsSection />);
    expect(await screen.findByText("BLACK20")).toBeInTheDocument();
    expect(
      screen.getByText(/20% por 3 ciclos · Plus · todos os produtos/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Usos: 4 de 50/)).toBeInTheDocument();
    expect(
      screen.getByText(/calculado e aplicado no servidor/),
    ).toBeInTheDocument();
  });

  it("vazio e erro", async () => {
    stub([]);
    const a = render(<SaasCuponsSection />);
    expect(await screen.findByText(/Nenhum cupom ainda/)).toBeInTheDocument();
    a.unmount();
    stub(500);
    render(<SaasCuponsSection />);
    expect(
      await screen.findByRole("button", { name: "Tentar de novo" }),
    ).toBeInTheDocument();
  });

  it("criar envia percentual, plano e ciclos; o código é normalizado em maiúsculas", async () => {
    const m = stub([]);
    render(<SaasCuponsSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Novo cupom" }));
    fireEvent.change(
      screen.getByLabelText("Código", { selector: "#cp-codigo" }),
      {
        target: { value: "bf2026" },
      },
    );
    fireEvent.change(screen.getByLabelText(/Percentual/), {
      target: { value: "15" },
    });
    fireEvent.change(screen.getByLabelText(/Vale por quantos ciclos/), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByLabelText("Plano Premium"));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(writes(m)).toHaveLength(1));
    const [url, init] = writes(m)[0];
    expect(url).toBe("/api/painel/saas/cupons");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      code: "BF2026",
      discountType: "PERCENT",
      discountValue: 15,
      durationCycles: 2,
      packages: ["premium"],
      products: [],
      status: "ACTIVE",
      usageLimit: null,
    });
  });

  it("valor fixo vira centavos", async () => {
    const m = stub([]);
    render(<SaasCuponsSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Novo cupom" }));
    fireEvent.change(
      screen.getByLabelText("Código", { selector: "#cp-codigo" }),
      {
        target: { value: "FIXO10" },
      },
    );
    fireEvent.change(screen.getByLabelText("Tipo de desconto"), {
      target: { value: "FIXED" },
    });
    fireEvent.change(screen.getByLabelText("Valor do desconto"), {
      target: { value: "10,00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(writes(m)).toHaveLength(1));
    expect(JSON.parse(String(writes(m)[0][1]?.body))).toMatchObject({
      discountType: "FIXED",
      discountValue: 1000,
    });
  });

  it("código repetido (409) aparece no formulário", async () => {
    stub([], 409);
    render(<SaasCuponsSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Novo cupom" }));
    fireEvent.change(
      screen.getByLabelText("Código", { selector: "#cp-codigo" }),
      {
        target: { value: "REPETIDO" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Já existe um cupom com este código",
    );
  });

  it("cupom já usado trava o código; pausar envia só o status", async () => {
    const m = stub([row]);
    render(<SaasCuponsSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));
    expect(
      screen.getByLabelText("Código", { selector: "#cp-codigo" }),
    ).toBeDisabled();
    expect(screen.getByText(/o código não muda/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    fireEvent.click(screen.getByRole("button", { name: "Pausar" }));
    await waitFor(() => expect(writes(m)).toHaveLength(1));
    expect(JSON.parse(String(writes(m)[0][1]?.body))).toEqual({
      status: "PAUSED",
    });
  });

  it("excluir pede confirmação que nomeia o cupom", async () => {
    const m = stub([row]);
    render(<SaasCuponsSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Excluir" }));
    expect(
      screen.getByText("BLACK20", { selector: "strong" }),
    ).toBeInTheDocument();
    expect(writes(m)).toHaveLength(0);
    const botoes = screen.getAllByRole("button", { name: "Excluir" });
    fireEvent.click(botoes[botoes.length - 1]);
    await waitFor(() => expect(writes(m)).toHaveLength(1));
    expect(writes(m)[0][1]?.method).toBe("DELETE");
  });

  it("simula e mostra de quanto por quanto, ou o motivo da recusa", async () => {
    stub([], 200, {
      ok: true,
      baseCents: 4900,
      discountCents: 980,
      finalCents: 3920,
      durationCycles: 3,
    });
    render(<SaasCuponsSection />);
    fireEvent.change(
      await screen.findByLabelText("Código", { selector: "#sim-codigo" }),
      {
        target: { value: "BLACK20" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Simular" }));
    expect(
      await screen.findByText(
        /por R\$\s*39,20 \(desconto de R\$\s*9,80\) por 3 ciclos/,
      ),
    ).toBeInTheDocument();
    cleanup();

    stub([], 200, {
      ok: false,
      reason: "EXPIRED",
      message: "Este cupom venceu.",
    });
    render(<SaasCuponsSection />);
    fireEvent.change(
      await screen.findByLabelText("Código", { selector: "#sim-codigo" }),
      {
        target: { value: "VELHO10" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Simular" }));
    expect(await screen.findByText("Este cupom venceu.")).toBeInTheDocument();
  });
});
