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
import { SaasIaModelos } from "./SaasIaModelos";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const model = {
  id: "m1",
  provider: "anthropic",
  modelId: "claude-haiku-5-5",
  label: "Rápido",
  inputCentsPerMTok: 500,
  outputCentsPerMTok: 2500,
  packages: ["plus"],
  active: false,
  providerKeyConfigured: false,
};

function stubFetch() {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("rotulos-planos"))
      return new Response("{}", { status: 500 });
    if (init?.method === "PUT") {
      return new Response(JSON.stringify({ model }), { status: 200 });
    }
    return new Response(JSON.stringify({ models: [model] }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("SaasIaModelos", () => {
  it("lista o modelo e avisa quando a chave do provedor não está no servidor", async () => {
    stubFetch();
    render(<SaasIaModelos />);
    expect(await screen.findByText("Rápido")).toBeInTheDocument();
    expect(screen.getByText(/ANTHROPIC_API_KEY/)).toBeInTheDocument();
  });

  it("ativar envia o modelo sem nenhuma chave de API no corpo", async () => {
    const fetchMock = stubFetch();
    render(<SaasIaModelos />);
    fireEvent.click(await screen.findByRole("button", { name: "Ativar" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([, init]) => init?.method === "PUT"),
      ).toBe(true),
    );
    const put = fetchMock.mock.calls.find(
      ([, init]) => init?.method === "PUT",
    )!;
    const body = JSON.parse(String(put[1]!.body));
    expect(body).toMatchObject({ modelId: "claude-haiku-5-5", active: true });
    expect(Object.keys(body)).not.toContain("apiKey");
  });
});
