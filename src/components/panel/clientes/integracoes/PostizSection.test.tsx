// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  render,
  screen,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import { PostizSection } from "./PostizSection";

const TWO_PAGES = [
  {
    externalIntegrationId: "fb-a",
    provider: "facebook",
    network: "FACEBOOK",
    displayName: "Página A",
    connected: true,
    supported: true,
  },
  {
    externalIntegrationId: "fb-b",
    provider: "facebook",
    network: "FACEBOOK",
    displayName: "Página B",
    connected: true,
    supported: true,
  },
];

function postiz(overrides: Record<string, unknown> = {}) {
  return {
    provider: "POSTIZ",
    configured: true,
    enabled: true,
    groupName: "Cliente A",
    available: true,
    channels: TWO_PAGES,
    selections: {},
    ...overrides,
  };
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Resposta do GET inicial da seção. */
function mockLoad(dto: Record<string, unknown>) {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ postiz: dto }),
  });
}

describe("PostizSection — nunca escolhe conta automaticamente", () => {
  it("com duas contas e nenhuma escolhida, nenhum rádio vem marcado", async () => {
    mockLoad(postiz());
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Página A")).toBeInTheDocument(),
    );

    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(2);
    for (const radio of radios) expect(radio).not.toBeChecked();
  });

  it("com UMA conta só também não marca nada sozinho", async () => {
    mockLoad(postiz({ channels: [TWO_PAGES[0]] }));
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Página A")).toBeInTheDocument(),
    );
    expect(screen.getByRole("radio")).not.toBeChecked();
  });

  it("avisa que a escolha é necessária quando há mais de uma conta", async () => {
    mockLoad(postiz());
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(
        screen.getByText(/2 contas nesta rede — escolha qual publica/i),
      ).toBeInTheDocument(),
    );
  });

  it("marca apenas a conta PERSISTIDA e não avisa mais", async () => {
    mockLoad(
      postiz({
        selections: {
          FACEBOOK: { externalIntegrationId: "fb-b", displayName: "Página B" },
        },
      }),
    );
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Página B")).toBeInTheDocument(),
    );

    const radios = screen.getAllByRole("radio");
    expect(radios[0]).not.toBeChecked();
    expect(radios[1]).toBeChecked();
    expect(screen.queryByText(/escolha qual publica/i)).not.toBeInTheDocument();
  });

  it("escolher uma conta envia channel + integrationId para o backend validar", async () => {
    mockLoad(postiz());
    render(<PostizSection clientId="client-a" />);
    await waitFor(() =>
      expect(screen.getByText("Página B")).toBeInTheDocument(),
    );

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        selection: { externalIntegrationId: "fb-b", displayName: "Página B" },
      }),
    });
    mockLoad(
      postiz({
        selections: {
          FACEBOOK: { externalIntegrationId: "fb-b", displayName: "Página B" },
        },
      }),
    );

    fireEvent.click(screen.getAllByRole("radio")[1]);

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url]) => typeof url === "string" && url.endsWith("/postiz/canais"),
      );
      expect(call).toBeDefined();
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({
        channel: "FACEBOOK",
        externalIntegrationId: "fb-b",
      });
    });
  });

  it("conta desconectada no Postiz não pode ser escolhida", async () => {
    mockLoad(
      postiz({
        channels: [{ ...TWO_PAGES[0], connected: false }],
      }),
    );
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText(/desconectada no Postiz/i)).toBeInTheDocument(),
    );
    expect(screen.getByRole("radio")).toBeDisabled();
  });

  it("cliente legado não mostra escolha de canal", async () => {
    mockLoad(
      postiz({
        provider: "LEGACY",
        enabled: false,
        channels: [],
        groupName: null,
      }),
    );
    render(<PostizSection clientId="client-a" />);

    await waitFor(() => expect(screen.getByText("Legado")).toBeInTheDocument());
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });

  it("erro do provider aparece sem expor detalhe interno", async () => {
    mockLoad(
      postiz({
        available: false,
        channels: [],
        error: { status: "AUTH", message: "A credencial Postiz foi recusada." },
      }),
    );
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(
        screen.getByText("A credencial Postiz foi recusada."),
      ).toBeInTheDocument(),
    );
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });
});
