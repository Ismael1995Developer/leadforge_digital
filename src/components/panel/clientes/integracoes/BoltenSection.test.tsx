// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { BoltenSection } from "./BoltenSection";

const BASE = "/api/painel/clientes/c1/bolten";
const P1 = "11111111-2222-3333-4444-555555555555";
const P2 = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const P3 = "99999999-8888-7777-6666-555555555555";

const fetchMock = vi.fn();

function json(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

function status(over: Record<string, unknown> = {}) {
  return { configured: true, canManage: true, link: null, ...over };
}

/** Roteia por URL + método; `projects` pode ser resposta ou erro. */
function routes(opts: {
  status?: Record<string, unknown>;
  projects?: { body: unknown; status?: number };
  link?: { body: unknown; status?: number };
}) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === BASE) return json({ bolten: status(opts.status) });
    if (url === `${BASE}/projects`) {
      return json(opts.projects?.body ?? {}, opts.projects?.status);
    }
    if (url === `${BASE}/link`) {
      return json(opts.link?.body ?? { ok: true }, opts.link?.status);
    }
    throw new Error(`rota inesperada ${url} ${init?.method}`);
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("BoltenSection", () => {
  it("desconectado: badge, botão Conectar e nenhum campo livre de id", async () => {
    routes({});
    render(<BoltenSection clientId="c1" />);
    expect(await screen.findByText("Não conectado")).toBeVisible();
    expect(screen.getByRole("button", { name: /Conectar/ })).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("conectado: projeto, id mascarado, última validação, trocar e desvincular", async () => {
    routes({
      status: {
        link: {
          projectId: P1,
          projectName: "Loja Centro",
          validatedAt: "2026-10-07T18:00:00.000Z",
        },
      },
    });
    render(<BoltenSection clientId="c1" />);
    expect(await screen.findByText("Conectado")).toBeVisible();
    expect(screen.getByText("Loja Centro")).toBeVisible();
    const id = screen.getByText("11111111…");
    expect(id).toHaveAttribute("title", P1);
    expect(screen.getByText("Última validação")).toBeVisible();
    expect(
      screen.getByRole("button", { name: /Trocar vínculo/ }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Desvincular" })).toBeVisible();
  });

  it("lista os projetos da Bolten e vincula o escolhido", async () => {
    routes({
      projects: {
        body: {
          projects: [
            { id: P1, name: "Loja Centro", linkedTo: null },
            { id: P2, name: "Clínica Sul", linkedTo: "OTHER" },
          ],
          truncated: false,
          total: 2,
        },
      },
      link: { body: { bolten: { link: { projectName: "Loja Centro" } } } },
    });
    render(<BoltenSection clientId="c1" />);
    fireEvent.click(await screen.findByRole("button", { name: /Conectar/ }));

    const loja = await screen.findByRole("radio", { name: /Loja Centro/ });
    expect(screen.getByRole("radio", { name: /Clínica Sul/ })).toBeDisabled();
    expect(screen.getByText("vinculado a outro cliente")).toBeVisible();
    const vincular = screen.getByRole("button", { name: /Vincular projeto/ });
    expect(vincular).toBeDisabled();

    fireEvent.click(loja);
    fireEvent.click(vincular);
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Cliente vinculado ao projeto “Loja Centro”.",
      ),
    );
    const [, init] = fetchMock.mock.calls.find(
      ([u, i]) => u === `${BASE}/link` && i?.method === "POST",
    )!;
    expect(JSON.parse(init.body)).toEqual({ projectId: P1 });
  });

  it("erro da API Bolten aparece com a mensagem do servidor e permite tentar de novo", async () => {
    routes({
      projects: {
        body: { error: "Limite de requisições da Bolten atingido." },
        status: 429,
      },
    });
    render(<BoltenSection clientId="c1" />);
    fireEvent.click(await screen.findByRole("button", { name: /Conectar/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Limite de requisições da Bolten atingido.",
    );
    expect(
      screen.getByRole("button", { name: "Tentar de novo" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Vincular projeto/ }),
    ).toBeNull();
  });

  it("truncated=true avisa que a lista está incompleta", async () => {
    routes({
      projects: {
        body: {
          projects: [{ id: P3, name: "Projeto A", linkedTo: null }],
          truncated: true,
          total: 250,
        },
      },
    });
    render(<BoltenSection clientId="c1" />);
    fireEvent.click(await screen.findByRole("button", { name: /Conectar/ }));
    expect(
      await screen.findByText(/A Bolten devolveu 1 de 250 projetos/),
    ).toBeVisible();
  });

  it("desvincular pede confirmação e chama só a rota local", async () => {
    routes({
      status: {
        link: { projectId: P1, projectName: "Loja Centro", validatedAt: null },
      },
    });
    render(<BoltenSection clientId="c1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Desvincular" }));
    expect(screen.getByText(/não são alterados/)).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: /Confirmar desvínculo/ }),
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Nada foi alterado na Bolten.",
      ),
    );
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}/link`, {
      method: "DELETE",
    });
  });

  it("sem chave no servidor avisa e não oferece conectar", async () => {
    routes({ status: { configured: false } });
    render(<BoltenSection clientId="c1" />);
    expect(
      await screen.findByText(/configure BOLTEN_API_KEY no servidor/),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /Conectar/ })).toBeNull();
  });

  it("colaborador vê o estado, sem ações", async () => {
    routes({
      status: {
        canManage: false,
        link: { projectId: P1, projectName: "Loja Centro", validatedAt: null },
      },
    });
    render(<BoltenSection clientId="c1" />);
    expect(await screen.findByText("Loja Centro")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
