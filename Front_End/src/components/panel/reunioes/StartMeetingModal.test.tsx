// @vitest-environment jsdom
/**
 * Contexto opcional Client/Deal no início da reunião (PR10) — cobre só o
 * contrato do componente: gate por `space.showClients`/`showCrm`, busca
 * leve (nunca `?all=1` nem o board inteiro), pré-seleção visual do Client
 * ao escolher um Deal, e o payload final enviado ao `POST`. O fluxo
 * completo de template/checklist já é implícito nos testes existentes
 * deste módulo (`ReunioesView.test.tsx`, `MeetingRoomModal.test.tsx`).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
} from "@testing-library/react";
import { StartMeetingModal } from "./StartMeetingModal";
import { getSpace } from "@backend/lib/spaces/config";
import type { MeetingTemplateDTO } from "@backend/lib/reunioes/types";

const TEMPLATES: MeetingTemplateDTO[] = [
  {
    ref: "tpl_1",
    name: "Template padrão",
    questions: [],
    defaultItems: [],
    builtin: true,
  },
];

let fetchMock: ReturnType<typeof vi.fn>;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown) {
  return { ok: true, json: async () => body };
}

describe("StartMeetingModal — contexto opcional Client/Deal (PR10)", () => {
  it("space com showClients e showCrm (marketing): mostra os dois seletores", () => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <StartMeetingModal
        space={getSpace("marketing")}
        templates={TEMPLATES}
        onCancel={vi.fn()}
        onStarted={vi.fn()}
      />,
    );
    expect(
      screen.getByText("Contexto da reunião (opcional)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Cliente")).toBeInTheDocument();
    expect(screen.getByText("Negócio")).toBeInTheDocument();
  });

  // `solar` cumpria este papel (showClients sem showCrm) até os Spaces
  // operacionais passarem a dispor de todos os módulos. Nenhum Space real tem
  // mais essa combinação, e o gate do componente continua valendo — então ele
  // é exercido com um SpaceConfig stubado, que é o que o componente recebe por
  // prop de qualquer forma.
  it("space só com showClients (sem CRM): mostra só o seletor de Cliente", () => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <StartMeetingModal
        space={{ ...getSpace("marketing"), showCrm: false }}
        templates={TEMPLATES}
        onCancel={vi.fn()}
        onStarted={vi.fn()}
      />,
    );
    expect(screen.getByText("Cliente")).toBeInTheDocument();
    expect(screen.queryByText("Negócio")).not.toBeInTheDocument();
  });

  it("space sem Client/CRM (particular): não mostra a seção de contexto", () => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <StartMeetingModal
        space={getSpace("particular")}
        templates={TEMPLATES}
        onCancel={vi.fn()}
        onStarted={vi.fn()}
      />,
    );
    expect(
      screen.queryByText("Contexto da reunião (opcional)"),
    ).not.toBeInTheDocument();
  });

  it("busca de Cliente: usa a rota leve (?options=1&q=), nunca ?all=1", async () => {
    fetchMock = vi.fn().mockResolvedValue(jsonResponse({ clients: [] }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <StartMeetingModal
        space={getSpace("marketing")}
        templates={TEMPLATES}
        onCancel={vi.fn()}
        onStarted={vi.fn()}
      />,
    );
    const input = screen.getByPlaceholderText("Buscar cliente…");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "Acme" } });

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringMatching(/^\/api\/painel\/clientes\?options=1&q=Acme$/),
      ),
    );
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("all=1"),
    );
  });

  it("busca de Negócio: usa /api/painel/crm/options, nunca o board completo (/api/painel/crm sem /options)", async () => {
    fetchMock = vi.fn().mockResolvedValue(jsonResponse({ deals: [] }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <StartMeetingModal
        space={getSpace("marketing")}
        templates={TEMPLATES}
        onCancel={vi.fn()}
        onStarted={vi.fn()}
      />,
    );
    const input = screen.getByPlaceholderText("Buscar negócio…");
    fireEvent.focus(input);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringMatching(/^\/api\/painel\/crm\/options\?/),
      ),
    );
  });

  it("selecionar um Negócio com clientId+clientName pré-seleciona o Cliente sem fetch extra (hotfix pós-#290)", async () => {
    fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.startsWith("/api/painel/crm/options")) {
        return jsonResponse({
          deals: [
            {
              id: "deal_1",
              title: "Negócio Acme",
              clientId: "cli_1",
              clientName: "Acme Ltda",
            },
          ],
        });
      }
      return jsonResponse({ clients: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <StartMeetingModal
        space={getSpace("marketing")}
        templates={TEMPLATES}
        onCancel={vi.fn()}
        onStarted={vi.fn()}
      />,
    );

    const dealInput = screen.getByPlaceholderText("Buscar negócio…");
    fireEvent.focus(dealInput);
    const option = await screen.findByText("Negócio Acme");
    fireEvent.click(option);

    await waitFor(() =>
      expect(screen.getByPlaceholderText("Buscar cliente…")).toHaveValue(
        "Acme Ltda",
      ),
    );
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/painel/clientes/cli_1"),
    );
  });

  it("trocar de Negócio (A→B) substitui o Cliente pré-selecionado, nunca mantém o anterior", async () => {
    fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.startsWith("/api/painel/crm/options")) {
        return jsonResponse({
          deals: [
            {
              id: "deal_a",
              title: "Negócio A",
              clientId: "cli_a",
              clientName: "Cliente A",
            },
            {
              id: "deal_b",
              title: "Negócio B",
              clientId: "cli_b",
              clientName: "Cliente B",
            },
          ],
        });
      }
      return jsonResponse({ clients: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <StartMeetingModal
        space={getSpace("marketing")}
        templates={TEMPLATES}
        onCancel={vi.fn()}
        onStarted={vi.fn()}
      />,
    );

    const dealInput = screen.getByPlaceholderText("Buscar negócio…");
    fireEvent.focus(dealInput);
    fireEvent.click(await screen.findByText("Negócio A"));
    await waitFor(() =>
      expect(screen.getByPlaceholderText("Buscar cliente…")).toHaveValue(
        "Cliente A",
      ),
    );

    fireEvent.focus(dealInput);
    fireEvent.click(await screen.findByText("Negócio B"));
    await waitFor(() =>
      expect(screen.getByPlaceholderText("Buscar cliente…")).toHaveValue(
        "Cliente B",
      ),
    );
  });

  it("trocar pra um Negócio SEM Cliente limpa o Cliente pré-selecionado", async () => {
    fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.startsWith("/api/painel/crm/options")) {
        return jsonResponse({
          deals: [
            {
              id: "deal_a",
              title: "Negócio A",
              clientId: "cli_a",
              clientName: "Cliente A",
            },
            {
              id: "deal_sem_cliente",
              title: "Negócio sem cliente",
              clientId: null,
              clientName: null,
            },
          ],
        });
      }
      return jsonResponse({ clients: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <StartMeetingModal
        space={getSpace("marketing")}
        templates={TEMPLATES}
        onCancel={vi.fn()}
        onStarted={vi.fn()}
      />,
    );

    const dealInput = screen.getByPlaceholderText("Buscar negócio…");
    fireEvent.focus(dealInput);
    fireEvent.click(await screen.findByText("Negócio A"));
    await waitFor(() =>
      expect(screen.getByPlaceholderText("Buscar cliente…")).toHaveValue(
        "Cliente A",
      ),
    );

    fireEvent.focus(dealInput);
    fireEvent.click(await screen.findByText("Negócio sem cliente"));
    await waitFor(() =>
      expect(screen.getByPlaceholderText("Buscar cliente…")).toHaveValue(""),
    );
  });

  it("iniciar reunião envia clientId/dealId escolhidos no payload do POST", async () => {
    fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.startsWith("/api/painel/clientes?options")) {
        return jsonResponse({
          clients: [{ id: "cli_1", companyName: "Acme Ltda" }],
        });
      }
      if (url === "/api/painel/reunioes") {
        return jsonResponse({ meeting: { id: "m1" } });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);
    const onStarted = vi.fn();
    render(
      <StartMeetingModal
        space={getSpace("marketing")}
        templates={TEMPLATES}
        onCancel={vi.fn()}
        onStarted={onStarted}
      />,
    );

    fireEvent.change(
      screen.getByPlaceholderText(
        "Ex.: Alinhamento semanal, Kickoff Cliente X…",
      ),
      { target: { value: "Reunião com contexto" } },
    );

    const clientInput = screen.getByPlaceholderText("Buscar cliente…");
    fireEvent.focus(clientInput);
    const option = await screen.findByText("Acme Ltda");
    fireEvent.click(option);

    fireEvent.click(screen.getByRole("button", { name: "Iniciar reunião" }));

    await waitFor(() => expect(onStarted).toHaveBeenCalledWith("m1"));
    const postCall = fetchMock.mock.calls.find(
      (c) => c[0] === "/api/painel/reunioes",
    );
    expect(postCall).toBeDefined();
    const body = JSON.parse(postCall![1].body);
    expect(body.clientId).toBe("cli_1");
    expect(body.dealId).toBeUndefined();
  });

  it("valores iniciais (PR11, botão 'Iniciar Kickoff'): pré-preenche template/título/cliente/negócio e envia tudo no POST", async () => {
    const templates: MeetingTemplateDTO[] = [
      ...TEMPLATES,
      {
        ref: "cliente",
        name: "Reunião com Cliente / Kickoff",
        questions: [],
        defaultItems: [],
        builtin: true,
      },
    ];
    fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url === "/api/painel/reunioes") {
        return jsonResponse({ meeting: { id: "m2" } });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);
    const onStarted = vi.fn();
    render(
      <StartMeetingModal
        space={getSpace("marketing")}
        templates={templates}
        onCancel={vi.fn()}
        onStarted={onStarted}
        initialTemplateRef="cliente"
        initialTitle="Kickoff — Acme Ltda"
        initialClientId="cli_1"
        initialClientLabel="Acme Ltda"
        initialDealId="deal_1"
        initialDealLabel="Negócio Acme"
      />,
    );

    expect(screen.getByDisplayValue("Kickoff — Acme Ltda")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Acme Ltda")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Negócio Acme")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Iniciar reunião" }));

    await waitFor(() => expect(onStarted).toHaveBeenCalledWith("m2"));
    const postCall = fetchMock.mock.calls.find(
      (c) => c[0] === "/api/painel/reunioes",
    );
    expect(postCall).toBeDefined();
    const body = JSON.parse(postCall![1].body);
    expect(body.templateRef).toBe("cliente");
    expect(body.title).toBe("Kickoff — Acme Ltda");
    expect(body.clientId).toBe("cli_1");
    expect(body.dealId).toBe("deal_1");
  });
});
