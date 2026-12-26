// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CouponField, couponFromLocation } from "./CouponField";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const noop = () => undefined;

describe("CouponField", () => {
  it("só habilita Aplicar com 3+ caracteres e chama onApply", () => {
    const onApply = vi.fn();
    const { rerender } = render(
      <CouponField
        value="AB"
        applied={null}
        error={null}
        busy={false}
        adjustments={null}
        onChange={noop}
        onApply={onApply}
        onRemove={noop}
      />,
    );
    expect(screen.getByRole("button", { name: "Aplicar" })).toBeDisabled();
    rerender(
      <CouponField
        value="ABC"
        applied={null}
        error={null}
        busy={false}
        adjustments={null}
        onChange={noop}
        onApply={onApply}
        onRemove={noop}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(onApply).toHaveBeenCalledTimes(1);
  });

  it("mostra o abatimento que o servidor calculou, com o total final", () => {
    render(
      <CouponField
        value="BF10"
        applied="BF10"
        error={null}
        busy={false}
        adjustments={{
          baseCents: 3000,
          discountCents: 300,
          creditCents: 400,
          totalCents: 2300,
          couponCode: "BF10",
        }}
        onChange={noop}
        onApply={noop}
        onRemove={noop}
      />,
    );
    expect(screen.getByText("Cupom BF10")).toBeInTheDocument();
    expect(screen.getByText(/Crédito de indicação/)).toBeInTheDocument();
    expect(screen.getByText(/R\$\s*23,00/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remover" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Cupom ou código/)).toBeDisabled();
  });

  it.each([
    [24, /por 24 cobranças, contando esta\. Depois, R\$\s*100,00/],
    [1, /só nesta cobrança\. Depois, R\$\s*100,00/],
    [null, /enquanto durar o convênio\. Sem ele, R\$\s*100,00/],
  ])("diz até quando vale o desconto e o valor depois (%s)", (n, text) => {
    render(
      <CouponField
        value=""
        applied={null}
        error={null}
        busy={false}
        adjustments={{
          baseCents: 10000,
          discountCents: 2500,
          creditCents: 0,
          totalCents: 7500,
          couponCode: "PARCEIRO",
          fromAgreement: true,
          discountCharges: n,
          afterDiscountCents: 10000,
        }}
        onChange={noop}
        onApply={noop}
        onRemove={noop}
      />,
    );
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("mostra o motivo da recusa", () => {
    render(
      <CouponField
        value="X"
        applied={null}
        error="Este cupom venceu."
        busy={false}
        adjustments={null}
        onChange={noop}
        onApply={noop}
        onRemove={noop}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Este cupom venceu.");
  });
});

describe("couponFromLocation", () => {
  it("lê o cupom da URL em maiúsculas e descarta formato inválido", () => {
    window.history.replaceState(null, "", "/checkout?cupom=black-friday");
    expect(couponFromLocation()).toBe("BLACK-FRIDAY");
    window.history.replaceState(null, "", "/checkout?cupom=a%20b");
    expect(couponFromLocation()).toBe("");
  });
});
