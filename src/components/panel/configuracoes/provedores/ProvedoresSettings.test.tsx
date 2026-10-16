// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { ProvedoresSettings } from "./ProvedoresSettings";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const overview = [
  {
    platform: "GOOGLE_BUSINESS",
    displayName: "Software X (sem API)",
    mode: "MANUAL",
    legacyQueue: false,
    enabled: true,
    configured: null,
    capabilities: [
      { capability: "PROVISION", execution: "MANUAL" },
      { capability: "SUSPEND", execution: "MANUAL" },
    ],
    boundClients: 3,
    pending: 2,
    escalated: 1,
    outcomeUnknown: 1,
    maxAttempts: 4,
    lastAction: {
      kind: "SUSPEND",
      at: "2026-10-25T12:00:00.000Z",
      execution: "MANUAL",
    },
    legacyHint: null,
  },
  {
    platform: "GOOGLE_ADS",
    displayName: "Software Y (API)",
    mode: "API",
    legacyQueue: false,
    enabled: false,
    configured: false,
    capabilities: [{ capability: "SUSPEND", execution: "API" }],
    boundClients: 0,
    pending: 0,
    escalated: 0,
    outcomeUnknown: 0,
    maxAttempts: 0,
    lastAction: null,
    legacyHint: null,
  },
  {
    platform: "BOLTEN",
    displayName: "Bolten",
    mode: "MANUAL",
    legacyQueue: true,
    enabled: false,
    configured: null,
    capabilities: [{ capability: "SUSPEND", execution: "MANUAL" }],
    boundClients: 5,
    pending: 1,
    escalated: 0,
    outcomeUnknown: 0,
    maxAttempts: 0,
    lastAction: null,
    legacyHint:
      "As ações do Bolten seguem na tela Configurações → Precificação → Custos externos → Ações Bolten.",
  },
];

const base = {
  clientId: "c1",
  clientName: "Loja Alfa",
  platform: "GOOGLE_BUSINESS",
  providerName: "Software X (sem API)",
  executionMode: "MANUAL",
  effectiveExecution: "MANUAL",
  status: "PENDING",
  reason: "ACTIVE",
  instruction: "Criar a conta do cliente no Software X e informar o ID.",
  requestedAt: "2026-10-26T15:00:00.000Z",
  attempts: 0,
  nextAttemptAt: null,
  lastErrorCode: null,
  outcomeUnknown: false,
  escalated: false,
  inProgress: false,
  externalRef: null,
  appliedAt: null,
  confirmedAt: null,
  confirmedByName: null,
  cancelledAt: null,
  cancelReason: null,
  note: null,
};

const provision = { ...base, id: "op-provision", kind: "PROVISION" };
const suspend = {
  ...base,
  id: "op-suspend",
  kind: "SUSPEND",
  clientName: "Loja Beta",
  externalRef: "conta-9",
  instruction: "Suspender a conta do cliente no Software X.",
};
const apiOp = {
  ...base,
  id: "op-api",
  kind: "SUSPEND",
  clientName: "Loja Gama",
  platform: "GOOGLE_ADS",
  providerName: "Software Y (API)",
  executionMode: "API",
  effectiveExecution: "API",
  attempts: 3,
  lastErrorCode: "NETWORK_ERROR",
  nextAttemptAt: "2026-10-26T16:00:00.000Z",
  instruction: null,
};
const unknownOp = {
  ...base,
  id: "op-unknown",
  kind: "SUSPEND",
  clientName: "Loja Delta",
  executionMode: "API",
  effectiveExecution: "MANUAL",
  escalated: true,
  outcomeUnknown: true,
  externalRef: "conta-7",
  lastErrorCode: "OUTCOME_UNKNOWN",
};

function list(items: unknown[], over: Record<string, unknown> = {}) {
  return {
    enabledPlatforms: ["GOOGLE_BUSINESS"],
    view: "pending",
    items,
    page: 1,
    pageSize: 20,
    total: items.length,
    pendingTotal: items.length,
    historyTotal: 0,
    ...over,
  };
}
const ok = (json: unknown) => ({
  ok: true,
  status: 200,
  json: async () => json,
});

function route(
  opts: { ops?: unknown[]; post?: () => unknown; providers?: unknown } = {},
) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      return (opts.post ?? (() => ok({ alreadyApplied: false })))();
    }
    if (url.startsWith("/api/painel/provedores/operacoes")) {
      return ok(list(opts.ops ?? [provision, suspend, apiOp, unknownOp]));
    }
    if (url === "/api/painel/provedores") {
      return ok({ providers: opts.providers ?? overview });
    }
    return { ok: false, status: 404, json: async () => ({}) };
  });
}

async function providersSection() {
  const section = await screen.findByRole("region", { name: "Provedores" });
  await within(section).findByText("Software X (sem API)");
  return section;
}

describe("ProvedoresSettings", () => {
  it("mostra cada provedor: modo, capacidades API/manual, configuração, vínculo, contadores e legado", async () => {
    route();
    render(<ProvedoresSettings />);
    const section = await providersSection();
    const x = within(section)
      .getByText("Software X (sem API)", { selector: "p" })
      .closest("li")!;
    expect(within(x).getByText("Manual")).toBeInTheDocument();
    expect(within(x).getByText("Ligado")).toBeInTheDocument();
    expect(within(x).getByText("Criar · manual")).toBeInTheDocument();
    expect(
      within(x).getByText("Escaladas ao operador").nextSibling,
    ).toHaveTextContent("1");
    expect(
      within(x).getByText("Resultado incerto").nextSibling,
    ).toHaveTextContent("1");
    expect(
      within(x).getByText("Maior nº de tentativas").nextSibling,
    ).toHaveTextContent("4");
    expect(
      within(x).getByText("Clientes vinculados").nextSibling,
    ).toHaveTextContent("3");
    expect(within(x).getByText(/Suspender conta/)).toBeInTheDocument();

    const y = within(section)
      .getByText("Software Y (API)", { selector: "p" })
      .closest("li")!;
    expect(within(y).getByText("Modo de prévia")).toBeInTheDocument();
    expect(within(y).getByText("Não configurado")).toBeInTheDocument();
    expect(within(y).getByText("Suspender · automático")).toBeInTheDocument();

    const bolten = within(section)
      .getByText("Bolten", { selector: "p" })
      .closest("li")!;
    expect(
      within(bolten).getByText("Fila própria (legado)"),
    ).toBeInTheDocument();
    expect(within(bolten).getByText(/Ações Bolten/)).toBeInTheDocument();
  });

  it("nenhum segredo, token ou chave chega ao DOM", async () => {
    route();
    const { container } = render(<ProvedoresSettings />);
    await providersSection();
    await screen.findByText("Loja Gama");
    const html = container.innerHTML.toLowerCase();
    for (const word of [
      "api_key",
      "apikey",
      "secret",
      "token",
      "bearer",
      "authorization",
    ]) {
      expect(html).not.toContain(word);
    }
  });

  it("operação automática mostra tentativas e não oferece confirmar; escalada incerta oferece resolver", async () => {
    route();
    render(<ProvedoresSettings />);
    const api = (await screen.findByText("Loja Gama")).closest("li")!;
    expect(within(api).getByText(/3 de 5/)).toBeInTheDocument();
    expect(within(api).getByText(/NETWORK_ERROR/)).toBeInTheDocument();
    expect(within(api).queryByRole("button")).toBeNull();

    const unk = screen.getByText("Loja Delta").closest("li")!;
    expect(within(unk).getByText("Resultado incerto")).toBeInTheDocument();
    expect(within(unk).getByText("Escalada ao operador")).toBeInTheDocument();
    expect(
      within(unk).getByRole("button", { name: "Resolver resultado incerto" }),
    ).toBeInTheDocument();
    expect(within(unk).queryByRole("button", { name: /Confirmar/ })).toBeNull();
  });

  it("sem provedor ligado a lista avisa o modo de prévia e não oferece confirmar", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.startsWith("/api/painel/provedores/operacoes")
        ? ok(list([provision], { enabledPlatforms: [] }))
        : ok({ providers: overview }),
    );
    render(<ProvedoresSettings />);
    expect(
      await screen.findByText(/modo de prévia e nada é criado/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Informar conta criada" }),
    ).toBeNull();
  });

  it("PROVISION: exige o id da conta e envia só appliedAt, note e externalRef", async () => {
    route({ ops: [provision] });
    render(<ProvedoresSettings />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Informar conta criada" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(
      within(dialog).getByLabelText("Id da conta criada no provedor"),
      { target: { value: "  conta-x-001 " } },
    );
    fireEvent.change(within(dialog).getByLabelText(/Observação/), {
      target: { value: "criado no painel" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar" }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find((c) => c[1]?.method === "POST");
      expect(post).toBeTruthy();
      expect(post![0]).toBe(
        "/api/painel/provedores/operacoes/op-provision/confirmar",
      );
      const body = JSON.parse(post![1].body);
      expect(Object.keys(body).sort()).toEqual([
        "appliedAt",
        "externalRef",
        "note",
      ]);
      expect(body.externalRef).toBe("conta-x-001");
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Execução registrada.",
    );
  });

  it("SUSPEND manual não pede id de conta e nunca envia status, tenant ou espaço", async () => {
    route({ ops: [suspend] });
    render(<ProvedoresSettings />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Confirmar que executei" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).queryByLabelText("Id da conta criada no provedor"),
    ).toBeNull();
    expect(within(dialog).getByText("conta-9")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar" }));
    await waitFor(() => {
      const post = fetchMock.mock.calls.find((c) => c[1]?.method === "POST")!;
      const body = JSON.parse(post[1].body);
      expect(Object.keys(body)).toEqual(["appliedAt"]);
      for (const forbidden of [
        "status",
        "tenantId",
        "space",
        "platform",
        "kind",
        "clientId",
      ]) {
        expect(body).not.toHaveProperty(forbidden);
      }
    });
  });

  it("resolver: o padrão seguro é NOT_APPLIED, sem data", async () => {
    route({ ops: [unknownOp] });
    render(<ProvedoresSettings />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Resolver resultado incerto" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Registrar resultado" }),
    );
    await waitFor(() => {
      const post = fetchMock.mock.calls.find((c) => c[1]?.method === "POST")!;
      expect(post[0]).toBe(
        "/api/painel/provedores/operacoes/op-unknown/resolver",
      );
      expect(JSON.parse(post[1].body)).toEqual({ resolution: "NOT_APPLIED" });
    });
  });

  it("409: mostra a mensagem do servidor e recarrega a lista", async () => {
    route({
      ops: [suspend],
      post: () => ({
        ok: false,
        status: 409,
        json: async () => ({
          error: "Esta operação não é mais necessária. Atualize a lista.",
        }),
      }),
    });
    render(<ProvedoresSettings />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Confirmar que executei" }),
    );
    const dialog = await screen.findByRole("dialog");
    const before = fetchMock.mock.calls.length;
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "não é mais necessária",
    );
    await waitFor(() =>
      expect(fetchMock.mock.calls.length).toBeGreaterThan(before + 1),
    );
  });

  it("não-admin (403) vê aviso e nada mais", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({}),
    });
    render(<ProvedoresSettings />);
    expect(
      await screen.findByText(/Somente administradores/),
    ).toBeInTheDocument();
  });
});
