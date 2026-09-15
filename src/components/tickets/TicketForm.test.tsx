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
import { TicketForm } from "./TicketForm";
import { TICKET_FORMS } from "@/lib/tickets/form-config";

/**
 * Portal público de chamados MyFamily: sem endereço, com o select de projeto
 * no lugar da caixa "relacionado a projeto". Escolher projeto envia só a
 * referência opaca — nunca id interno, bug/melhoria ou cobrança.
 */

const CONFIG = TICKET_FORMS.myfamily;
const fetchMock = vi.fn();

const PROJETOS = [
  {
    ref: "ref-b2b",
    name: "Integração B2B/B2C",
    phase: "BETA",
    warrantyEndsAt: null,
  },
  {
    ref: "ref-comercial",
    name: "Automação Comercial",
    phase: "WARRANTY",
    warrantyEndsAt: "2026-10-15",
  },
];

function mockApi(projects: unknown[] | "erro" = PROJETOS) {
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url === "/api/turnstile") {
      return Promise.resolve({
        ok: true,
        json: async () => ({ siteKey: null }),
      });
    }
    if (url.startsWith("/api/chamados/projetos")) {
      return projects === "erro"
        ? Promise.resolve({ ok: false, json: async () => ({}) })
        : Promise.resolve({ ok: true, json: async () => ({ projects }) });
    }
    if (url === "/api/chamados" && init?.method === "POST") {
      return Promise.resolve({
        ok: true,
        json: async () => ({ ok: true, ticket: { code: "MF-0099" } }),
      });
    }
    return Promise.resolve({ ok: false, json: async () => ({}) });
  });
}

function preencherObrigatorios() {
  fireEvent.change(screen.getByPlaceholderText("Seu nome"), {
    target: { value: "Maria" },
  });
  fireEvent.change(screen.getByPlaceholderText("voce@empresa.com"), {
    target: { value: "maria@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Suporte \/ Ajuda/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Autorizo o uso/ }));
}

function corpoEnviado() {
  const call = fetchMock.mock.calls.find(
    ([url, init]) => url === "/api/chamados" && init?.method === "POST",
  );
  return JSON.parse(call![1].body);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TicketForm — portal MyFamily", () => {
  it("não pede endereço nem mostra a caixa antiga de projeto", async () => {
    mockApi();
    render(<TicketForm space="myfamily" config={CONFIG} />);
    await screen.findByRole("option", { name: /Integração B2B\/B2C/ });

    expect(screen.queryByText(/CEP/)).toBeNull();
    expect(screen.queryByText(/Endereço/)).toBeNull();
    expect(screen.queryByText(/Bairro/)).toBeNull();
    expect(
      screen.queryByText("Este chamado está relacionado a um projeto?"),
    ).toBeNull();
    expect(
      screen.getByLabelText("Projeto relacionado (opcional)"),
    ).toBeVisible();
  });

  it("lista projetos com nomes amigáveis e 'Não sei'", async () => {
    mockApi();
    render(<TicketForm space="myfamily" config={CONFIG} />);
    await screen.findByRole("option", { name: /Integração B2B\/B2C/ });

    const opcoes = Array.from(
      screen
        .getByLabelText("Projeto relacionado (opcional)")
        .querySelectorAll("option"),
    ).map((o) => o.textContent);
    expect(opcoes).toEqual([
      "Selecione um projeto",
      "Não sei / Não tenho certeza",
      "Integração B2B/B2C — Beta / Homologação",
      "Automação Comercial — Garantia até 15/10/2026",
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/chamados/projetos?space=myfamily",
    );
  });

  it("sem projetos: select desabilitado e aviso, sem bloquear a abertura", async () => {
    mockApi([]);
    render(<TicketForm space="myfamily" config={CONFIG} />);
    expect(
      await screen.findByText(
        /Nenhum projeto em Beta ou Garantia disponível no momento/,
      ),
    ).toBeVisible();
    expect(
      screen.getByLabelText("Projeto relacionado (opcional)"),
    ).toBeDisabled();

    preencherObrigatorios();
    fireEvent.click(screen.getByRole("button", { name: /Abrir chamado/ }));
    expect(await screen.findByText("MF-0099")).toBeVisible();
  });

  it("falha ao listar projetos também não bloqueia", async () => {
    mockApi("erro");
    render(<TicketForm space="myfamily" config={CONFIG} />);
    expect(
      await screen.findByText(/Não foi possível carregar os projetos agora/),
    ).toBeVisible();
    preencherObrigatorios();
    fireEvent.click(screen.getByRole("button", { name: /Abrir chamado/ }));
    expect(await screen.findByText("MF-0099")).toBeVisible();
  });

  it("'Não sei' envia o chamado sem referência de projeto e sem endereço", async () => {
    mockApi();
    render(<TicketForm space="myfamily" config={CONFIG} />);
    const select = await screen.findByLabelText(
      "Projeto relacionado (opcional)",
    );
    await screen.findByRole("option", { name: /Não sei/ });
    fireEvent.change(select, { target: { value: "__nao_sei__" } });
    preencherObrigatorios();
    fireEvent.click(screen.getByRole("button", { name: /Abrir chamado/ }));

    await waitFor(() => expect(corpoEnviado()).toBeTruthy());
    const body = corpoEnviado();
    expect(body).not.toHaveProperty("projectRef");
    for (const campo of [
      "cep",
      "address",
      "addressNumber",
      "complement",
      "neighborhood",
      "city",
      "state",
      "relatedToProject",
      "projectReference",
    ]) {
      expect(body).not.toHaveProperty(campo);
    }
  });

  it("projeto escolhido envia SÓ a referência opaca", async () => {
    mockApi();
    render(<TicketForm space="myfamily" config={CONFIG} />);
    await screen.findByRole("option", { name: /Integração B2B\/B2C/ });
    fireEvent.change(screen.getByLabelText("Projeto relacionado (opcional)"), {
      target: { value: "ref-b2b" },
    });
    preencherObrigatorios();
    fireEvent.click(screen.getByRole("button", { name: /Abrir chamado/ }));

    await waitFor(() => expect(corpoEnviado()).toBeTruthy());
    const body = corpoEnviado();
    expect(body.projectRef).toBe("ref-b2b");
    for (const campo of [
      "projectPlanId",
      "workKind",
      "billingKind",
      "billable",
      "projectLinkState",
    ]) {
      expect(body).not.toHaveProperty(campo);
    }
  });
});
