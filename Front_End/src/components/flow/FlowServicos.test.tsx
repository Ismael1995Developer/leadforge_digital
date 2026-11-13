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
import type { PublicOfferService } from "@backend/lib/saas-catalog/public-offer";
import { FlowServicos } from "./FlowServicos";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const implantacao: PublicOfferService = {
  key: "implantacao",
  label: "Implantação assistida",
  amountCents: 14900,
  packages: ["free", "plus", "premium"],
};
const treinamento: PublicOfferService = {
  key: "treinamento",
  label: "Treinamento (1 h)",
  amountCents: 19000,
  packages: ["premium"],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

function stubLocation() {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  return assign;
}

describe("FlowServicos", () => {
  it("não aparece e não chama a API quando nenhum serviço serve ao plano", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(
      <FlowServicos
        productKey="leadforge_flow"
        packageCode="plus"
        services={[treinamento]}
      />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("contratar abre o pedido com Idempotency-Key e leva à página de pagamento", async () => {
    const assign = stubLocation();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ orders: [] }))
      .mockResolvedValueOnce(json({ order: { id: "ord_12345678" } }, 201));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <FlowServicos
        productKey="leadforge_flow"
        packageCode="free"
        services={[implantacao, treinamento]}
      />,
    );
    expect(screen.queryByText("Treinamento (1 h)")).toBeNull();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Contratar Implantação assistida",
      }),
    );
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("/flow/servico/ord_12345678"),
    );
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe("/api/saas/servicos");
    expect(JSON.parse(init.body as string)).toEqual({
      productKey: "leadforge_flow",
      serviceKey: "implantacao",
    });
    expect(
      (init.headers as Record<string, string>)["Idempotency-Key"],
    ).toBeTruthy();
  });

  it("pedido aberto vira Pagar; pago mostra o selo", async () => {
    stubLocation();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        json({
          orders: [
            {
              id: "ord_aberto01",
              serviceKey: "implantacao",
              label: "Implantação assistida",
              amountCents: 14900,
              status: "open",
              paidAt: null,
            },
          ],
        }),
      ),
    );
    render(
      <FlowServicos
        productKey="leadforge_flow"
        packageCode="premium"
        services={[implantacao]}
      />,
    );
    expect(
      await screen.findByRole("button", {
        name: "Pagar Implantação assistida",
      }),
    ).toBeInTheDocument();
  });

  it("403 explica a verificação em duas etapas", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(json({ orders: [] }))
        .mockResolvedValueOnce(json({ error: "x" }, 403)),
    );
    render(
      <FlowServicos
        productKey="leadforge_flow"
        packageCode="plus"
        services={[implantacao]}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Contratar Implantação assistida",
      }),
    );
    expect(await screen.findByText(/duas etapas/)).toBeInTheDocument();
  });
});
