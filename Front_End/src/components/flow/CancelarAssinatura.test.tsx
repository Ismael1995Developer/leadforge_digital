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
import { CancelarAssinatura } from "./CancelarAssinatura";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mockApi(status = 200, body: Record<string, unknown> = {}) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
      return {
        ok: status === 200,
        status,
        headers: { get: () => null },
        json: async () => body,
      };
    }),
  );
  return calls;
}

const props = {
  productKey: "erp_juridico" as const,
  periodEnd: "2032-02-10T03:00:00.000Z",
};

describe("CancelarAssinatura", () => {
  it("ativa: confirma antes, diz até quando usa e que não há devolução proporcional", async () => {
    const calls = mockApi(200, { outcome: "cancelled", recurrence: "none" });
    const onDone = vi.fn();
    render(<CancelarAssinatura {...props} status="active" onDone={onDone} />);
    fireEvent.click(screen.getByText("Cancelar assinatura"));
    expect(screen.getByText(/continua usando até/)).toBeInTheDocument();
    expect(
      screen.getByText(/Não há devolução proporcional/),
    ).toBeInTheDocument();
    expect(calls).toHaveLength(0); // nada enviado antes de confirmar
    fireEvent.click(screen.getByText("Confirmar cancelamento"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls[0]?.url).toBe("/api/saas/assinaturas/cancelar");
    expect(calls[0]?.body).toMatchObject({ productKey: "erp_juridico" });
    expect(String(calls[0]?.body.idempotencyKey).length).toBeGreaterThanOrEqual(
      8,
    );
  });

  it("em atraso: avisa que encerra na hora", () => {
    mockApi();
    render(
      <CancelarAssinatura {...props} status="past_due" onDone={vi.fn()} />,
    );
    fireEvent.click(screen.getByText("Cancelar assinatura"));
    expect(screen.getByText(/encerra a assinatura agora/)).toBeInTheDocument();
  });

  it("cancelamento agendado: mostra a data e permite desistir", async () => {
    const calls = mockApi(200, { outcome: "revoked", manualRenewal: true });
    const onDone = vi.fn();
    render(
      <CancelarAssinatura
        {...props}
        status="cancel_at_period_end"
        onDone={onDone}
      />,
    );
    expect(screen.getByText(/não será cobrado de novo/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Desistir do cancelamento"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls[0]?.url).toBe("/api/saas/assinaturas/desistir");
    expect(
      screen.getByText(/renovação deste cartão será cobrada por link/),
    ).toBeInTheDocument();
  });

  it("erro do servidor aparece e a tela continua", async () => {
    mockApi(409, {
      error: "Não é possível cancelar agora. Fale com o suporte.",
    });
    const onDone = vi.fn();
    render(<CancelarAssinatura {...props} status="active" onDone={onDone} />);
    fireEvent.click(screen.getByText("Cancelar assinatura"));
    fireEvent.click(screen.getByText("Confirmar cancelamento"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Fale com o suporte",
    );
    expect(onDone).not.toHaveBeenCalled();
  });

  it("sem 2FA o servidor responde 403 e a tela leva a ativar", async () => {
    mockApi(403, { error: "x" });
    render(<CancelarAssinatura {...props} status="active" onDone={vi.fn()} />);
    fireEvent.click(screen.getByText("Cancelar assinatura"));
    fireEvent.click(screen.getByText("Confirmar cancelamento"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "verificação em duas etapas",
    );
  });

  it("estados sem cancelamento (encerrada, estornada, pendente) não mostram nada", () => {
    mockApi();
    for (const status of [
      "ended",
      "refunded",
      "pending_payment",
      "abandoned",
    ]) {
      const { container, unmount } = render(
        <CancelarAssinatura {...props} status={status} onDone={vi.fn()} />,
      );
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });
});
