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
import { SaasTrialCard, trialSummary } from "./SaasTrialCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const view = (over: Record<string, unknown> = {}) => ({
  productKey: "erp_juridico",
  enabled: true,
  durationDays: null,
  versionDays: 90,
  effectiveDays: 90,
  source: "default",
  pending: null,
  history: [],
  ...over,
});

function mockApi(v = view()) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body as string | undefined });
      if (method === "POST") {
        return { ok: true, json: async () => ({ ok: true, changed: true }) };
      }
      return { ok: true, json: async () => v };
    }),
  );
  return calls;
}

describe("SaasTrialCard", () => {
  it("resume o que o próximo cadastro recebe, vindo do servidor", () => {
    expect(trialSummary(view() as never)).toMatch(/recebe 90 dia/);
    expect(
      trialSummary(view({ enabled: false, effectiveDays: 0 }) as never),
    ).toMatch(/Desligado/);
  });

  it("mostra o estado e só confirma com motivo de 10+ caracteres", async () => {
    mockApi();
    render(<SaasTrialCard productKey="erp_juridico" productLabel="LegisPro" />);
    expect(await screen.findByText(/recebe 90 dia/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Alterar"));
    const confirmar = await screen.findByText("Confirmar");
    expect(confirmar).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "curto" },
    });
    expect(confirmar).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "campanha de lançamento" },
    });
    expect(confirmar).not.toBeDisabled();
  });

  it("recusa dias fora de 1 a 90 antes de enviar", async () => {
    mockApi();
    render(<SaasTrialCard productKey="erp_juridico" productLabel="LegisPro" />);
    fireEvent.click(await screen.findByText("Alterar"));
    fireEvent.change(await screen.findByLabelText(/Dias de teste/), {
      target: { value: "120" },
    });
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "campanha de lançamento" },
    });
    expect(screen.getByText("Confirmar")).toBeDisabled();
    expect(screen.getByText(/inteiro de 1 a 90/)).toBeInTheDocument();
  });

  it("desligar envia só enabled=false e o motivo", async () => {
    const calls = mockApi();
    render(<SaasTrialCard productKey="erp_juridico" productLabel="LegisPro" />);
    fireEvent.click(await screen.findByText("Alterar"));
    fireEvent.click(await screen.findByLabelText(/Desligado/));
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "sem trial no lançamento" },
    });
    fireEvent.click(screen.getByText("Confirmar"));
    await waitFor(() => {
      const post = calls.find((c) => c.method === "POST");
      expect(post).toBeTruthy();
      expect(JSON.parse(post!.body!)).toEqual({
        enabled: false,
        reason: "sem trial no lançamento",
      });
    });
    expect(
      await screen.findByText("Política do trial atualizada."),
    ).toBeInTheDocument();
  });

  it("mostra a mudança agendada e o histórico", async () => {
    mockApi(
      view({
        pending: {
          enabled: false,
          durationDays: null,
          effectiveFrom: "2027-01-10T00:00:00.000Z",
        },
        history: [
          {
            seq: 1,
            enabled: false,
            durationDays: null,
            reason: "motivo antigo",
            effectiveFrom: null,
            createdAt: "2026-12-01T00:00:00.000Z",
          },
        ],
      }),
    );
    render(<SaasTrialCard productKey="erp_juridico" productLabel="LegisPro" />);
    expect(await screen.findByText(/Agendado para/)).toBeInTheDocument();
    expect(screen.getByText(/motivo antigo/)).toBeInTheDocument();
  });
});
