// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { NewsletterPopup } from "./NewsletterPopup";
import { NEWSLETTER_POPUP_KEY } from "@backend/lib/newsletter/popup-storage";

const FORM_ID = "ca1bef31-9f04-4b5c-9248-28ca99e38464";
const embedScripts = () =>
  document.querySelectorAll('script[src*="cdn-reach.hostinger.com"]');

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.querySelectorAll("script").forEach((s) => s.remove());
});

describe("NewsletterPopup", () => {
  it("não aparece de imediato; abre depois de 5 s com o formulário e o script do Reach", () => {
    render(<NewsletterPopup />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(embedScripts()).toHaveLength(0);

    act(() => void vi.advanceTimersByTime(5000));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      document.querySelector(`[data-reach-form="${FORM_ID}"]`),
    ).toBeInTheDocument();
    expect(embedScripts()).toHaveLength(1);
  });

  it("uma vez só: fechar e voltar à página (nova montagem) não abre de novo", () => {
    const first = render(<NewsletterPopup />);
    act(() => void vi.advanceTimersByTime(5000));
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    first.unmount();

    render(<NewsletterPopup />);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(embedScripts()).toHaveLength(0);
  });

  it("quem já viu há menos de 365 dias nunca baixa o script de terceiro", () => {
    window.localStorage.setItem(
      NEWSLETTER_POPUP_KEY,
      String(Date.now() - 100 * 24 * 60 * 60 * 1000),
    );
    render(<NewsletterPopup />);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(embedScripts()).toHaveLength(0);
  });

  it("fecha com ESC e libera a rolagem da página", () => {
    render(<NewsletterPopup />);
    act(() => void vi.advanceTimersByTime(5000));
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe("");
  });
});
