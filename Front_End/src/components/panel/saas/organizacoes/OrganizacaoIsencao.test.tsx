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
import { OrganizacaoIsencao, exemptionBadge } from "./OrganizacaoIsencao";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const products = [{ key: "erp_juridico", name: "LegisPro" }];

const view = (over: Record<string, unknown> = {}) => ({
  productKey: "erp_juridico",
  exempt: false,
  packageCode: null,
  periodEndsAt: null,
  reason: null,
  since: null,
  hasPaidSubscription: false,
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

describe("OrganizacaoIsencao", () => {
  it("o selo diz a data ou 'sem prazo'", () => {
    expect(exemptionBadge(view() as never)).toBe("");
    expect(exemptionBadge(view({ exempt: true }) as never)).toBe(
      "Isento (sem prazo)",
    );
    expect(
      exemptionBadge(
        view({
          exempt: true,
          periodEndsAt: "2027-03-10T12:00:00.000Z",
        }) as never,
      ),
    ).toMatch(/Isento até 10\/03\/2027/);
  });

  it("isentar exige motivo de 10+ caracteres e envia produto, plano e sem prazo", async () => {
    const calls = mockApi();
    render(<OrganizacaoIsencao organizationId="org1" products={products} />);
    fireEvent.click(await screen.findByText("Isentar de cobrança"));
    const confirmar = await screen.findByText("Isentar");
    expect(confirmar).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "cortesia combinada" },
    });
    expect(confirmar).not.toBeDisabled();
    fireEvent.click(confirmar);
    await waitFor(() => {
      const post = calls.find((c) => c.method === "POST");
      expect(post).toBeTruthy();
      expect(post!.url).toBe("/api/painel/saas/organizacoes/org1/isencao");
      expect(JSON.parse(post!.body!)).toEqual({
        productKey: "erp_juridico",
        action: "enable",
        reason: "cortesia combinada",
        packageCode: "plus",
        periodEndsAt: null,
      });
    });
    expect(await screen.findByText("Isenção concedida.")).toBeInTheDocument();
  });

  it("quem paga hoje vê o aviso de que a assinatura encerra e não há estorno", async () => {
    mockApi(view({ hasPaidSubscription: true }));
    render(<OrganizacaoIsencao organizationId="org1" products={products} />);
    fireEvent.click(await screen.findByText("Isentar de cobrança"));
    expect(
      await screen.findByText(/encerra a assinatura agora/),
    ).toHaveTextContent("Não há estorno automático");
  });

  it("isento: mostra o selo, o motivo e permite desativar com motivo", async () => {
    const calls = mockApi(
      view({
        exempt: true,
        packageCode: "plus",
        reason: "cortesia combinada",
        since: "2026-12-01T10:00:00.000Z",
        history: [
          {
            createdAt: "2026-12-01T10:00:00.000Z",
            standing: "active",
            packageCode: "plus",
            periodEndsAt: null,
            reason: "cortesia combinada",
            actorName: "Ana Master",
          },
        ],
      }),
    );
    render(<OrganizacaoIsencao organizationId="org1" products={products} />);
    expect(await screen.findByText("Isento (sem prazo)")).toBeInTheDocument();
    expect(screen.getByText(/Motivo: cortesia combinada/)).toBeInTheDocument();
    // Feature-060.4: início da isenção e responsável pela concessão.
    expect(screen.getByText(/desde/)).toBeInTheDocument();
    expect(screen.getByText(/por Ana Master/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Desativar isenção"));
    fireEvent.change(await screen.findByLabelText(/Motivo/), {
      target: { value: "fim da cortesia combinada" },
    });
    fireEvent.click(screen.getByText("Desativar"));
    await waitFor(() => {
      const post = calls.find((c) => c.method === "POST");
      expect(JSON.parse(post!.body!)).toEqual({
        productKey: "erp_juridico",
        action: "disable",
        reason: "fim da cortesia combinada",
      });
    });
  });

  it("resposta fora do contrato vira erro na tela, sem quebrar", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ outra: "coisa" }) })),
    );
    render(<OrganizacaoIsencao organizationId="org1" products={products} />);
    expect(
      await screen.findByText("Não foi possível carregar a isenção."),
    ).toBeInTheDocument();
  });
});
