// @vitest-environment jsdom
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { CheckoutResult } from "./CheckoutBrick";

// O Payment Brick real roda num iframe do Mercado Pago; aqui ele vira um stub
// que expõe o `onError` recebido, para simular o erro que o MP dispara.
type BrickError = {
  type: "critical" | "non_critical";
  cause: string;
  message: string;
};
let onErrorDoBrick: ((e: BrickError) => void) | undefined;
vi.mock("@mercadopago/sdk-react", () => ({
  initMercadoPago: vi.fn(),
  Payment: (props: { onError?: (e: BrickError) => void }) => {
    onErrorDoBrick = props.onError;
    return <div>formulário do Mercado Pago</div>;
  },
}));

async function renderCheckout(
  onResult: Mock<(result: CheckoutResult) => void>,
) {
  vi.stubEnv("NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY", "TEST-chave-publica");
  vi.resetModules();
  const { CheckoutBrick } = await import("./CheckoutBrick");
  render(<CheckoutBrick amount={10} description="Teste" onResult={onResult} />);
  await screen.findByText("formulário do Mercado Pago");
}

beforeEach(() => {
  onErrorDoBrick = undefined;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("CheckoutBrick — erros do Payment Brick", () => {
  it("erro não crítico (CEP do boleto com 401) não derruba o formulário", async () => {
    const onResult = vi.fn();
    await renderCheckout(onResult);

    onErrorDoBrick?.({
      type: "non_critical",
      cause: "get_address_data_failed",
      message: "address lookup failed",
    });

    expect(onResult).not.toHaveBeenCalled();
  });

  it("erro crítico continua trocando o formulário pela mensagem de erro", async () => {
    const onResult = vi.fn();
    await renderCheckout(onResult);

    onErrorDoBrick?.({
      type: "critical",
      cause: "fields_setup_failed",
      message: "setup failed",
    });

    expect(onResult).toHaveBeenCalledWith({
      ok: false,
      error: "Erro ao carregar o formulário.",
    });
  });
});
