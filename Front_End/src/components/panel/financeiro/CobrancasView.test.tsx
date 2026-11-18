// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { InvoiceDTO } from "@backend/lib/financeiro/types";
import { CobrancasView } from "./CobrancasView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const fatura = (over: Partial<InvoiceDTO>): InvoiceDTO =>
  ({
    id: over.id ?? "inv",
    description: "Fatura",
    amount: 100,
    dueDate: "2026-11-10T12:00:00.000Z",
    status: "PENDING",
    type: "RECEIVABLE",
    clientName: "Cliente A",
    chargeSentAt: null,
    overdue: false,
    ...over,
  }) as InvoiceDTO;

describe("CobrancasView — período (Feature-045.5)", () => {
  it("em aberto vem sempre; paga/cancelada só do período escolhido", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const invoices = url.includes("status=PENDING")
          ? [
              fatura({
                id: "aberta-antiga",
                description: "Vencida de maio",
                dueDate: "2026-05-10T12:00:00.000Z",
                overdue: true,
              }),
            ]
          : [
              // o período devolve também a pendente do mês; não pode duplicar
              fatura({ id: "aberta-mes", description: "Do mês em aberto" }),
              fatura({
                id: "paga-mes",
                description: "Paga no mês",
                status: "PAID",
              }),
            ];
        return { ok: true, json: async () => ({ invoices }) };
      }),
    );

    render(<CobrancasView />);

    expect(await screen.findByText("Vencida de maio")).toBeInTheDocument();
    expect(screen.getByText("Paga no mês")).toBeInTheDocument();
    // Pendente só entra pela busca de "em aberto" (sem duplicar).
    expect(screen.queryByText("Do mês em aberto")).not.toBeInTheDocument();
    expect(screen.getByText("Pagos no período")).toBeInTheDocument();
    expect(urls).toContain(
      "/api/painel/financeiro?type=RECEIVABLE&status=PENDING",
    );
    const mes = String(new Date().getMonth() + 1).padStart(2, "0");
    expect(
      urls.some(
        (u) =>
          u.includes(`month=${mes}`) &&
          u.includes(`year=${new Date().getFullYear()}`),
      ),
    ).toBe(true);
  });
});
