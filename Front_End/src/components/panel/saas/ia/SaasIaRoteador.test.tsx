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
import { AI_MODELS_CHANGED, SaasIaRoteador } from "./SaasIaRoteador";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe("SaasIaRoteador", () => {
  it("busca, mostra o preço calculado no servidor e adiciona sem mandar preço", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json({
          settings: { fxCentsPerUsd: 550, marginPct: 30 },
          routerKeyConfigured: true,
          enabled: false,
        }),
      )
      .mockResolvedValueOnce(
        json({
          models: [
            {
              modelId: "anthropic/claude-x",
              name: "Claude X",
              contextLength: 200000,
              inputCentsPerMTok: 2145,
              outputCentsPerMTok: 10725,
              inCatalog: false,
            },
          ],
        }),
      )
      .mockResolvedValueOnce(json({ model: { id: "m1" } }));
    vi.stubGlobal("fetch", fetchMock);
    const changed = vi.fn();
    window.addEventListener(AI_MODELS_CHANGED, changed);

    render(<SaasIaRoteador />);
    expect(await screen.findByDisplayValue("5,5")).toBeInTheDocument();
    expect(
      screen.getByText("IA desligada (SAAS_AI_ENABLED)"),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Buscar modelo no roteador"), {
      target: { value: "claude" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Buscar" }));
    expect(await screen.findByText(/R\$\s21,45/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));

    await waitFor(() => expect(changed).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[2]!;
    expect(url).toBe("/api/saas/admin/ia/roteador");
    const body = JSON.parse(init.body);
    expect(body).toEqual({
      modelId: "anthropic/claude-x",
      label: "Claude X",
      packages: ["plus", "premium"],
      active: false,
    });
    expect(await screen.findByText("No catálogo")).toBeInTheDocument();
    window.removeEventListener(AI_MODELS_CHANGED, changed);
  });
});
