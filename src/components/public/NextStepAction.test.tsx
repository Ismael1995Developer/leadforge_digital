// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { isSafeStepUrl, NextStepAction } from "./NextStepAction";

const TOKEN = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

const assign = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("isSafeStepUrl", () => {
  it("aceita só /cobranca/<token> e /contrato/<token>", () => {
    expect(isSafeStepUrl(`/cobranca/${TOKEN}`)).toBe(true);
    expect(isSafeStepUrl(`/contrato/${TOKEN}`)).toBe(true);
  });
  it("recusa redirect aberto, esquema, caminho de outra área e ids curtos", () => {
    for (const bad of [
      "https://evil.example/cobranca/abc12345",
      "//evil.example/cobranca/abc12345",
      "/painel/financeiro",
      "/cobranca/../painel",
      "/cobranca/curto",
      "javascript:alert(1)",
      "",
      null,
      undefined,
    ]) {
      expect(isSafeStepUrl(bad as string | null)).toBe(false);
    }
  });
});

describe("NextStepAction", () => {
  it("logo após o aceite: botão de pagamento e redirecionamento automático", () => {
    render(
      <NextStepAction
        next={{ kind: "PAYMENT", url: `/cobranca/${TOKEN}` }}
        autoRedirect
      />,
    );
    expect(
      screen.getByRole("link", { name: "Ir para o pagamento" }),
    ).toHaveAttribute("href", `/cobranca/${TOKEN}`);
    expect(assign).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(2100);
    });
    expect(assign).toHaveBeenCalledWith(`/cobranca/${TOKEN}`);
  });

  it("no refresh: só o CTA, sem redirecionamento automático", () => {
    render(
      <NextStepAction
        next={{ kind: "SIGN_CONTRACT", url: `/contrato/${TOKEN}` }}
        autoRedirect={false}
      />,
    );
    expect(
      screen.getByRole("link", { name: "Assinar o contrato" }),
    ).toHaveAttribute("href", `/contrato/${TOKEN}`);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(assign).not.toHaveBeenCalled();
  });

  it("sem próximo passo (NONE) ou URL insegura: nada é mostrado nem redirecionado", () => {
    const { container, rerender } = render(
      <NextStepAction next={{ kind: "NONE", url: null }} autoRedirect />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(
      <NextStepAction
        next={{ kind: "PAYMENT", url: "https://evil.example/x" }}
        autoRedirect
      />,
    );
    expect(container).toBeEmptyDOMElement();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(assign).not.toHaveBeenCalled();
  });
});
