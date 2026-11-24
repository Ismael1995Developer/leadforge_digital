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
import { SaasOnboardingAdmin } from "./SaasOnboardingAdmin";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const step = (
  id: string,
  title: string,
  factKey: string,
  sortOrder: number,
) => ({
  id,
  productKey: "leadforge_flow",
  sortOrder,
  title,
  description: null,
  href: "/flow/crm",
  factKey,
  active: true,
});

const payload = {
  steps: [
    step("a1", "Primeiro", "flow.contact", 10),
    step("a2", "Segundo", "flow.deal", 20),
  ],
  metrics: {
    organizations: 4,
    completed: 1,
    abandoned: 2,
    steps: [
      { stepId: "a1", title: "Primeiro", done: 3, rate: 75 },
      { stepId: "a2", title: "Segundo", done: 1, rate: 25 },
    ],
  },
  facts: { leadforge_flow: ["flow.contact", "flow.deal", "flow.task"] },
};

function stubFetch(
  extra?: (url: string, init?: RequestInit) => Response | null,
) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const custom = extra?.(url, init);
    if (custom) return custom;
    return new Response(JSON.stringify(payload), { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("SaasOnboardingAdmin", () => {
  it("mostra passos, métricas e só oferece fatos ainda não usados", async () => {
    stubFetch();
    render(<SaasOnboardingAdmin />);
    expect(await screen.findByText(/1\. Primeiro/)).toBeInTheDocument();
    expect(screen.getByText("Concluíram")).toBeInTheDocument();
    expect(screen.getByText(/3 de 4 organizações \(75%\)/)).toBeInTheDocument();
    const opcoes = Array.from(
      (screen.getByLabelText("Conclui quando") as HTMLSelectElement).options,
    ).map((o) => o.value);
    expect(opcoes).toEqual(["", "flow.task"]);
  });

  it("não deixa subir o primeiro nem descer o último", async () => {
    stubFetch();
    render(<SaasOnboardingAdmin />);
    await screen.findByText(/1\. Primeiro/);
    expect(screen.getByLabelText("Subir Primeiro")).toBeDisabled();
    expect(screen.getByLabelText("Descer Segundo")).toBeDisabled();
  });

  it("descer envia a nova ordem ao servidor", async () => {
    const fn = stubFetch((url, init) =>
      url.endsWith("/ordem") && init?.method === "PUT"
        ? new Response("{}", { status: 200 })
        : null,
    );
    render(<SaasOnboardingAdmin />);
    await screen.findByText(/1\. Primeiro/);
    fireEvent.click(screen.getByLabelText("Descer Primeiro"));
    await waitFor(() => {
      const put = fn.mock.calls.find(([, i]) => i?.method === "PUT");
      expect(put).toBeTruthy();
      expect(JSON.parse(put![1]!.body as string)).toEqual({
        productKey: "leadforge_flow",
        ids: ["a2", "a1"],
      });
    });
  });

  it("falha da API aparece como alerta", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    render(<SaasOnboardingAdmin />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível carregar",
    );
  });

  it("trocar de produto recarrega os passos daquele produto", async () => {
    const fn = stubFetch();
    render(<SaasOnboardingAdmin />);
    await screen.findByText(/1\. Primeiro/);
    fireEvent.change(screen.getByLabelText("Produto"), {
      target: { value: "erp_juridico" },
    });
    await waitFor(() =>
      expect(
        fn.mock.calls.some(([u]) => String(u).includes("produto=erp_juridico")),
      ).toBe(true),
    );
  });
});
