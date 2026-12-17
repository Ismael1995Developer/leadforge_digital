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
import type { SignupAccessView } from "@backend/lib/saas-catalog/signup-access";
import { SaasCadastroCard } from "./SaasCadastroCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const off: SignupAccessView = {
  productKey: "leadforge_flow",
  serverEnabled: true,
  released: false,
  releasedVersionNumber: null,
  releasedAt: null,
  latestVersionNumber: 3,
  latestStage: "internal_test" as const,
};
const on: SignupAccessView = {
  ...off,
  released: true,
  releasedVersionNumber: 3,
  releasedAt: "2026-11-11T00:00:00.000Z",
};

function stub(view: SignupAccessView, post = 200, changed = true) {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === "POST"
      ? { ok: post === 200, status: post, json: async () => ({ changed }) }
      : { ok: true, status: 200, json: async () => view },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderCard = () =>
  render(
    <SaasCadastroCard
      productKey="leadforge_flow"
      productLabel="LeadForge Flow"
    />,
  );

describe("SaasCadastroCard", () => {
  it("desligado: oferece ligar e pede motivo antes de enviar", async () => {
    const fetchMock = stub(off);
    renderCard();
    expect(await screen.findByText("Desligado")).toBeInTheDocument();
    expect(screen.getByText(/Cadastro do plano Basic/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ligar cadastro" }));
    const confirmar = screen
      .getAllByRole("button", { name: "Ligar cadastro" })
      .at(-1)!;
    expect(confirmar).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "Abrir o Basic para o piloto" },
    });
    fireEvent.click(confirmar);
    await waitFor(() =>
      expect(screen.getByText("Cadastro ligado.")).toBeInTheDocument(),
    );
    const post = fetchMock.mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(JSON.parse(String(post[1]?.body))).toEqual({
      action: "enable",
      reason: "Abrir o Basic para o piloto",
    });
  });

  it("ligado: mostra a versão e desligar usa o botão destrutivo", async () => {
    stub(on);
    renderCard();
    expect(await screen.findByText("Ligado")).toBeInTheDocument();
    expect(screen.getByText(/versão 3 da oferta/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Desligar cadastro" }));
    expect(
      screen.getByText(/Quem já tem conta não é afetado/),
    ).toBeInTheDocument();
  });

  it("avisa quando está ligado aqui mas o servidor mantém o cadastro desligado", async () => {
    stub({ ...on, serverEnabled: false });
    renderCard();
    expect(await screen.findByText(/SAAS_PUBLIC_SIGNUP/)).toBeInTheDocument();
  });

  it("sem versão publicada não dá para ligar", async () => {
    stub({ ...off, latestVersionNumber: null });
    renderCard();
    expect(
      await screen.findByText(/ainda não tem versão publicada/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ligar cadastro" }),
    ).toBeDisabled();
  });

  it("erro do servidor na alteração aparece no diálogo e não marca sucesso", async () => {
    stub(off, 500);
    renderCard();
    fireEvent.click(
      await screen.findByRole("button", { name: "Ligar cadastro" }),
    );
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "Abrir o Basic para o piloto" },
    });
    fireEvent.click(
      screen.getAllByRole("button", { name: "Ligar cadastro" }).at(-1)!,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível alterar",
    );
    expect(screen.queryByText("Cadastro ligado.")).not.toBeInTheDocument();
  });

  it("falha ao ler o estado oferece nova tentativa", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })),
    );
    renderCard();
    expect(
      await screen.findByRole("button", { name: "Tentar de novo" }),
    ).toBeInTheDocument();
  });

  it("ligado numa versão antiga: avisa e libera a versão publicada", async () => {
    const fetchMock = stub({
      ...on,
      releasedVersionNumber: 2,
      latestVersionNumber: 3,
      latestStage: "approved",
    });
    renderCard();
    expect(
      await screen.findByText(/ainda mostram a versão 2/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Liberar versão 3" }));
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "Preço novo do plano Plus" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    const confirmar = screen
      .getAllByRole("button", { name: "Liberar versão 3" })
      .at(-1)!;
    fireEvent.click(confirmar);
    await waitFor(() =>
      expect(screen.getByText(/Versão 3 liberada/)).toBeInTheDocument(),
    );
    const post = fetchMock.mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(JSON.parse(String(post[1]?.body))).toMatchObject({
      action: "enable",
      confirmCommercial: true,
    });
  });

  it("ligado na última versão: não oferece liberar de novo", async () => {
    stub(on);
    renderCard();
    expect(await screen.findByText("Ligado")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Liberar versão/ }),
    ).not.toBeInTheDocument();
  });
});
