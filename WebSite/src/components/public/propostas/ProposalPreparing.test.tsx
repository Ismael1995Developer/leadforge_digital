// @vitest-environment jsdom
/**
 * Hotfix final PR 7 (itens 2 e 7): o componente de espera da página
 * pública nunca pode ficar em polling infinito, e precisa parar de chamar
 * `router.refresh()` assim que desmonta (a página real desmonta este
 * componente quando o Server Component volta a renderizar a proposta —
 * `sendProposalByEmail`/`markSentByShareTokenDetailed` já são cobertos por
 * teste de integração à parte em `repository.send-email.integration.test.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, act } from "@testing-library/react";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

import { ProposalPreparing } from "./ProposalPreparing";

describe("ProposalPreparing — polling do link público", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    refresh.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("chama router.refresh() a cada ~1s enquanto está montado", async () => {
    render(<ProposalPreparing />);
    expect(refresh).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(refresh).toHaveBeenCalledTimes(4);
  });

  it("para de chamar router.refresh() ao desmontar — nunca continua em loop depois disso", async () => {
    const { unmount } = render(<ProposalPreparing />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(refresh).toHaveBeenCalledTimes(2);

    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(refresh).toHaveBeenCalledTimes(2); // não cresce mais
  });

  it("encerra o polling sozinho no timeout de ~45s — nunca fica em loop infinito — e mostra aviso", async () => {
    render(<ProposalPreparing />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(45_000);
    });
    const callsAtTimeout = refresh.mock.calls.length;
    expect(callsAtTimeout).toBeGreaterThan(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(refresh).toHaveBeenCalledTimes(callsAtTimeout); // parou de crescer

    expect(
      screen.getByText(/demorando mais que o esperado/i),
    ).toBeInTheDocument();
  });

  it("não exibe nenhum dado da proposta (nome, e-mail, valor) — só o texto estático genérico", () => {
    render(<ProposalPreparing />);
    expect(screen.getByText(/Preparando sua proposta/i)).toBeInTheDocument();
    expect(screen.queryByText(/@/)).not.toBeInTheDocument();
  });
});
